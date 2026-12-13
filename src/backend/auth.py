"""Optional named API-key authentication with coarse roles.

Keys are configured by an operator as ``name:role:token`` entries separated by
semicolons. When ``STARFORGE_AUTH_REQUIRED`` is false (the local default), the
API remains open and falls back to an analyst-supplied display name. When it is
true, every API route except health/status requires a valid key.

This is service authentication for a single-tenant deployment, not a full user
account system. Keys should be long random values supplied through the server
environment and rotated like passwords.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Iterable

from fastapi import HTTPException, Request, status

_ROLES = {"viewer", "analyst", "admin"}
_ROLE_RANK = {"viewer": 1, "analyst": 2, "admin": 3}
_NAME_RE = re.compile(r"[^A-Za-z0-9 ._-]+")
_PUBLIC_PATHS = {"/api/health", "/api/auth/status"}


@dataclass(frozen=True)
class Principal:
    name: str
    role: str = "analyst"
    authenticated: bool = False

    def has_role(self, role: str) -> bool:
        return _ROLE_RANK.get(self.role, 0) >= _ROLE_RANK.get(role, 99)


class AuthConfigError(ValueError):
    pass


def parse_api_keys(value: str | None) -> dict[str, Principal]:
    """Parse ``name:role:token`` entries into a token-to-principal mapping."""
    principals: dict[str, Principal] = {}
    if not value or not value.strip():
        return principals
    names: set[str] = set()
    for entry in value.split(";"):
        if not entry.strip():
            continue
        name, separator, remainder = entry.partition(":")
        role, role_separator, token = remainder.partition(":")
        name = name.strip()
        role = role.strip().lower()
        token = token.strip()
        if (
            not separator
            or not role_separator
            or not name
            or len(name) > 40
            or not name.isascii()
            or any(char.isspace() for char in name)
            or role not in _ROLES
            or len(token) < 32
            or not token.isascii()
            or any(char.isspace() for char in token)
        ):
            raise AuthConfigError(
                "STARFORGE_API_KEYS entries must be ASCII name:role:token triples with "
                "roles viewer|analyst|admin and whitespace-free tokens of at least 32 characters."
            )
        normalized = name.casefold()
        if normalized in names:
            raise AuthConfigError("STARFORGE_API_KEYS names must be unique.")
        if token in principals:
            raise AuthConfigError("Each STARFORGE_API_KEYS token must be unique.")
        names.add(normalized)
        principals[token] = Principal(name=name, role=role, authenticated=True)
    return principals


def _header_token(request: Request) -> str | None:
    token = request.headers.get("x-api-key", "").strip()
    if token:
        return token
    authorization = request.headers.get("authorization", "").strip()
    if authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return None


def _display_name(request: Request) -> str:
    raw = request.headers.get("x-analyst", "").strip()
    cleaned = _NAME_RE.sub("", raw).strip()[:40]
    return cleaned or "local-analyst"


def resolve_principal(request: Request, *, auth_required: bool, api_keys: dict[str, Principal]) -> Principal:
    """Resolve and validate the caller identity for this request."""
    token = _header_token(request)
    if token:
        principal = api_keys.get(token)
        if principal is not None:
            return principal
        if auth_required:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid API key.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        return Principal(name=_display_name(request), role="admin", authenticated=False)

    if auth_required:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Send X-API-Key or Authorization: Bearer <key>.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    # Local development: open API, but preserve a self-declared analyst name.
    return Principal(name=_display_name(request), role="admin", authenticated=False)


def require_roles(request: Request, *roles: str) -> Principal:
    """Require the request principal to hold one of the supplied roles."""
    principal: Principal | None = getattr(request.state, "principal", None)
    if principal is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No authenticated principal for this request.",
        )
    if principal.role == "admin" or any(principal.role == role for role in roles):
        return principal
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=f"Role '{principal.role}' cannot perform this action; requires {' or '.join(roles)}.",
    )


def is_public_path(path: str) -> bool:
    return path in _PUBLIC_PATHS or path.startswith("/docs") or path == "/openapi.json"


def auth_status_payload(
    *, required: bool, api_keys: dict[str, Principal], principal: Principal
) -> dict[str, object]:
    return {
        "auth_required": required,
        "configured_keys": len(api_keys),
        "principal": {"name": principal.name, "role": principal.role, "authenticated": principal.authenticated},
        "note": (
            "API keys are configured. Send X-API-Key or a Bearer token."
            if api_keys
            else "No API keys configured. Local development mode accepts any caller."
        ),
    }


def iter_principals(api_keys: dict[str, Principal]) -> Iterable[Principal]:
    return api_keys.values()
