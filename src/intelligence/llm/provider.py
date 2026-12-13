"""Provider abstraction for the optional LLM reasoning layer.

The LLM is never allowed to produce detections, positions, or correlation
decisions. It receives a bounded evidence catalogue and returns explanations
that must cite evidence IDs. Without configuration the layer falls back to
deterministic templates.

Two OpenAI-compatible providers can be configured: a primary (for example a
hosted API) and a fallback (for example a local Ollama server). The fallback is
used automatically when the primary is unavailable, out of quota, or times out.
"""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Any

_RETRYABLE_HTTP = {408, 409, 425, 429, 500, 502, 503, 504}


@dataclass(frozen=True)
class LLMConfig:
    base_url: str
    api_key: str
    model: str
    timeout_s: float = 45.0
    temperature: float = 0.1
    fallback_base_url: str = ""
    fallback_api_key: str = ""
    fallback_model: str = ""
    fallback_timeout_s: float = 120.0
    max_retries: int = 2
    retry_backoff_s: float = 0.5
    max_tokens: int = 900

    @property
    def primary_configured(self) -> bool:
        return bool(self.base_url and self.model)

    @property
    def fallback_configured(self) -> bool:
        return bool(self.fallback_base_url and self.fallback_model)

    @property
    def configured(self) -> bool:
        return self.primary_configured or self.fallback_configured

    @classmethod
    def from_env(cls) -> "LLMConfig":
        return cls(
            base_url=os.getenv("STARFORGE_LLM_BASE_URL", "").strip().rstrip("/"),
            api_key=os.getenv("STARFORGE_LLM_API_KEY", "").strip(),
            model=os.getenv("STARFORGE_LLM_MODEL", "").strip(),
            timeout_s=float(os.getenv("STARFORGE_LLM_TIMEOUT_SECONDS", "45")),
            temperature=float(os.getenv("STARFORGE_LLM_TEMPERATURE", "0.1")),
            fallback_base_url=os.getenv("STARFORGE_LLM_FALLBACK_BASE_URL", "")
            .strip()
            .rstrip("/"),
            fallback_api_key=os.getenv("STARFORGE_LLM_FALLBACK_API_KEY", "").strip(),
            fallback_model=os.getenv("STARFORGE_LLM_FALLBACK_MODEL", "").strip(),
            fallback_timeout_s=float(os.getenv("STARFORGE_LLM_FALLBACK_TIMEOUT_SECONDS", "120")),
            max_retries=max(0, int(os.getenv("STARFORGE_LLM_MAX_RETRIES", "2"))),
            retry_backoff_s=max(0.0, float(os.getenv("STARFORGE_LLM_RETRY_BACKOFF_SECONDS", "0.5"))),
            max_tokens=max(128, int(os.getenv("STARFORGE_LLM_MAX_TOKENS", "900"))),
        )

    def status(self) -> dict[str, Any]:
        providers = []
        if self.primary_configured:
            providers.append(
                {
                    "role": "primary",
                    "model": self.model,
                    "base_url_host": _host_only(self.base_url),
                }
            )
        if self.fallback_configured:
            providers.append(
                {
                    "role": "fallback",
                    "model": self.fallback_model,
                    "base_url_host": _host_only(self.fallback_base_url),
                }
            )
        return {
            "configured": self.configured,
            "model": self.model if self.primary_configured else self.fallback_model or None,
            "base_url_host": _host_only(
                self.base_url if self.primary_configured else self.fallback_base_url
            ),
            "mode": "llm" if self.configured else "rules",
            "fallback_configured": self.fallback_configured,
            "providers": providers,
        }


def _host_only(url: str) -> str | None:
    if not url:
        return None
    try:
        return urllib.parse.urlsplit(url).netloc
    except Exception:
        return None


class LLMNotConfigured(RuntimeError):
    pass


class LLMRequestError(RuntimeError):
    pass


@dataclass(frozen=True)
class _Endpoint:
    role: str
    base_url: str
    api_key: str
    model: str
    timeout_s: float


@dataclass
class LLMProvider:
    """Minimal OpenAI-compatible chat-completions client with retries and fallback."""

    config: LLMConfig = field(default_factory=LLMConfig.from_env)
    last_provider: str | None = None
    last_model: str | None = None

    def _endpoints(self) -> list[_Endpoint]:
        endpoints: list[_Endpoint] = []
        if self.config.primary_configured:
            endpoints.append(
                _Endpoint(
                    role="primary",
                    base_url=self.config.base_url,
                    api_key=self.config.api_key,
                    model=self.config.model,
                    timeout_s=self.config.timeout_s,
                )
            )
        if self.config.fallback_configured:
            endpoints.append(
                _Endpoint(
                    role="fallback",
                    base_url=self.config.fallback_base_url,
                    api_key=self.config.fallback_api_key,
                    model=self.config.fallback_model,
                    timeout_s=self.config.fallback_timeout_s,
                )
            )
        return endpoints

    def complete(self, system: str, user: str, *, json_mode: bool = True) -> str:
        if not self.config.configured:
            raise LLMNotConfigured(
                "No LLM endpoint configured (set STARFORGE_LLM_BASE_URL/STARFORGE_LLM_MODEL "
                "or STARFORGE_LLM_FALLBACK_BASE_URL/STARFORGE_LLM_FALLBACK_MODEL)"
            )

        failures: list[str] = []
        for endpoint in self._endpoints():
            try:
                content = self._complete_with_retries(endpoint, system, user, json_mode=json_mode)
            except LLMRequestError as exc:
                failures.append(f"{endpoint.role} ({endpoint.model}): {exc}")
                continue
            self.last_provider = endpoint.role
            self.last_model = endpoint.model
            return content

        raise LLMRequestError("; ".join(failures) or "No LLM provider available")

    def _complete_with_retries(
        self,
        endpoint: _Endpoint,
        system: str,
        user: str,
        *,
        json_mode: bool,
    ) -> str:
        attempts = self.config.max_retries + 1
        last_error: LLMRequestError | None = None
        for attempt in range(attempts):
            try:
                return self._complete_once(endpoint, system, user, json_mode=json_mode)
            except _FormatUnsupported:
                # Some OpenAI-compatible servers reject response_format. Retry once
                # without it; the reasoning layer already strips code fences.
                return self._complete_once(endpoint, system, user, json_mode=False)
            except _RetryableLLMError as exc:
                last_error = LLMRequestError(str(exc))
                if attempt < attempts - 1:
                    time.sleep(self.config.retry_backoff_s * (2**attempt))
                    continue
                raise last_error from exc
        raise last_error or LLMRequestError("LLM request failed")

    def _complete_once(
        self,
        endpoint: _Endpoint,
        system: str,
        user: str,
        *,
        json_mode: bool,
    ) -> str:
        payload: dict[str, Any] = {
            "model": endpoint.model,
            "temperature": self.config.temperature,
            "max_tokens": self.config.max_tokens,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}

        request = urllib.request.Request(
            f"{endpoint.base_url}/chat/completions",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                **({"Authorization": f"Bearer {endpoint.api_key}"} if endpoint.api_key else {}),
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=endpoint.timeout_s) as response:
                body = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")[:500]
            if exc.code == 400 and json_mode and "response_format" in detail.lower():
                raise _FormatUnsupported(detail) from exc
            message = f"LLM request failed ({exc.code}): {detail}"
            if exc.code in _RETRYABLE_HTTP:
                raise _RetryableLLMError(message) from exc
            raise LLMRequestError(message) from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise _RetryableLLMError(f"LLM request failed: {exc}") from exc
        except json.JSONDecodeError as exc:
            raise LLMRequestError(f"LLM response was not JSON: {exc}") from exc

        try:
            return str(body["choices"][0]["message"]["content"])
        except (KeyError, IndexError, TypeError) as exc:
            raise LLMRequestError("LLM response did not contain a message") from exc


class _RetryableLLMError(LLMRequestError):
    pass


class _FormatUnsupported(LLMRequestError):
    pass
