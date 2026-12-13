"""Provider-level tests for retries, fallback, and JSON-mode compatibility."""

from __future__ import annotations

import io
import json
import urllib.error
import urllib.request

import pytest

from src.intelligence.llm.provider import (
    LLMConfig,
    LLMNotConfigured,
    LLMProvider,
    LLMRequestError,
)


class _Response:
    status = 200

    def __init__(self, content: str) -> None:
        self._body = io.BytesIO(
            json.dumps({"choices": [{"message": {"content": content}}]}).encode()
        )

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def read(self, *args):
        return self._body.read(*args)


def _http_error(url: str, code: int, body: bytes = b'{"error":"nope"}') -> urllib.error.HTTPError:
    return urllib.error.HTTPError(url, code, "error", None, io.BytesIO(body))


def _config() -> LLMConfig:
    return LLMConfig(
        base_url="https://primary.example/v1",
        api_key="primary-key",
        model="primary-model",
        fallback_base_url="http://127.0.0.1:11434/v1",
        fallback_api_key="ollama",
        fallback_model="fallback-model",
        max_retries=1,
        retry_backoff_s=0.0,
    )


def test_falls_back_when_primary_is_out_of_quota(monkeypatch) -> None:
    calls: list[str] = []

    def fake_urlopen(request, timeout=None):
        calls.append(request.full_url)
        if "primary.example" in request.full_url:
            raise _http_error(request.full_url, 429)
        return _Response('{"answer":"from local"}')

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    provider = LLMProvider(_config())
    assert provider.complete("system", "user") == '{"answer":"from local"}'
    assert sum("primary.example" in url for url in calls) == 2
    assert provider.last_provider == "fallback"
    assert provider.last_model == "fallback-model"


def test_retries_transient_primary_failure_then_succeeds(monkeypatch) -> None:
    attempts = {"count": 0}

    def fake_urlopen(request, timeout=None):
        attempts["count"] += 1
        if attempts["count"] == 1:
            raise _http_error(request.full_url, 503)
        return _Response('{"answer":"recovered"}')

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    provider = LLMProvider(_config())
    assert provider.complete("system", "user") == '{"answer":"recovered"}'
    assert attempts["count"] == 2
    assert provider.last_provider == "primary"


def test_retries_without_response_format_when_server_rejects_it(monkeypatch) -> None:
    payloads: list[dict] = []

    def fake_urlopen(request, timeout=None):
        payload = json.loads(request.data.decode())
        payloads.append(payload)
        if "response_format" in payload:
            raise _http_error(
                request.full_url,
                400,
                b'{"error":"response_format is not supported"}',
            )
        return _Response('{"answer":"no json mode"}')

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    provider = LLMProvider(_config())
    assert provider.complete("system", "user") == '{"answer":"no json mode"}'
    assert len(payloads) == 2
    assert "response_format" in payloads[0]
    assert "response_format" not in payloads[1]


def test_all_providers_failing_raises_combined_error(monkeypatch) -> None:
    def fake_urlopen(request, timeout=None):
        raise _http_error(request.full_url, 401, b'{"error":"bad key"}')

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    provider = LLMProvider(_config())
    with pytest.raises(LLMRequestError) as excinfo:
        provider.complete("system", "user")
    message = str(excinfo.value)
    assert "primary" in message and "fallback" in message


def test_unconfigured_provider_fails_explicitly() -> None:
    provider = LLMProvider(LLMConfig(base_url="", api_key="", model=""))
    with pytest.raises(LLMNotConfigured):
        provider.complete("system", "user")


def test_status_lists_providers_without_leaking_keys() -> None:
    status = _config().status()
    assert status["configured"] is True
    assert status["fallback_configured"] is True
    assert [item["role"] for item in status["providers"]] == ["primary", "fallback"]
    assert "primary-key" not in str(status)
    assert "ollama" not in str(status)
