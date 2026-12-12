"""Security, upload validation, path traversal protection, and rate limiting utilities."""

from __future__ import annotations

import os
import re
import threading
import time
from collections import defaultdict, deque
from pathlib import Path

from fastapi import HTTPException, Request, status

_SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._-]+")


def sanitize_filename(filename: str | None, default_name: str = "upload") -> str:
    """Strip directory paths and unsafe characters from user-supplied filenames."""
    raw = (filename or "").replace("\\", "/").split("/")[-1].strip()
    cleaned = _SAFE_NAME_RE.sub("_", raw).lstrip("._")
    if not cleaned:
        return default_name
    return cleaned[:120]


def safe_child_path(base_dir: Path, child_name: str) -> Path:
    """Resolve a path strictly inside base_dir, rejecting path traversal."""
    root = Path(base_dir).resolve()
    root.mkdir(parents=True, exist_ok=True)
    candidate = (root / child_name).resolve()
    if not candidate.is_relative_to(root):
        raise ValueError("Unsafe storage path rejected.")
    return candidate


def verify_sar_image_magic(suffix: str, content: bytes) -> None:
    """Verify file magic bytes match the declared raster/image extension."""
    ext = suffix.lower()
    if ext in {".tif", ".tiff"}:
        if not (
            content.startswith(b"II*\x00")
            or content.startswith(b"MM\x00*")
            or content.startswith(b"II+\x00")
            or content.startswith(b"MM\x00+")
        ):
            raise ValueError("File header does not match a valid TIFF/GeoTIFF image.")
    elif ext == ".png":
        if not content.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError("File header does not match a valid PNG image.")
    elif ext in {".jpg", ".jpeg"}:
        if not content.startswith(b"\xff\xd8\xff"):
            raise ValueError("File header does not match a valid JPEG image.")
    elif ext == ".webp":
        if not (len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP"):
            raise ValueError("File header does not match a valid WebP image.")


def validate_sar_upload(
    filename: str | None,
    content_type: str | None,
    content: bytes,
    allowed_extensions: set[str],
    max_bytes: int,
) -> tuple[str, str]:
    """Validate uploaded SAR filename, content type, size, and magic bytes."""
    raw_lower = (filename or "").lower()
    if raw_lower.endswith(".safe") or raw_lower.endswith(".safe.zip") or ".safe/" in raw_lower:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=(
                "Sentinel-1 .SAFE archives contain multi-file XML manifests and measurement GeoTIFFs "
                "and cannot be uploaded as a single raw file. Extract the measurement GeoTIFF "
                "(.tif/.tiff) or calibrated PNG/JPEG image to run inference."
            ),
        )

    safe_name = sanitize_filename(filename, default_name="sar_upload")
    suffix = Path(safe_name).suffix.lower()
    if suffix not in allowed_extensions:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported SAR file format '{suffix or 'unknown'}'. Supported: {sorted(allowed_extensions)}.",
        )

    if len(content) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"File exceeds {max_bytes // (1024 * 1024)} MB upload limit.",
        )
    if not content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded SAR file is empty.",
        )

    # Reject obvious non-image MIME types when supplied cleanly
    if content_type:
        ct = content_type.split(";")[0].strip().lower()
        if ct and not (
            ct.startswith("image/")
            or ct in {"application/octet-stream", "application/x-geotiff", "application/tiff"}
        ):
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail=f"Unsupported SAR MIME type '{ct}'.",
            )

    try:
        verify_sar_image_magic(suffix, content)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=str(exc),
        ) from exc

    return safe_name, suffix


def validate_csv_upload(filename: str | None, content: bytes, max_bytes: int) -> str:
    """Validate uploaded CSV filename, size, and UTF-8 decodability."""
    safe_name = sanitize_filename(filename, default_name="ais_dataset.csv")
    if Path(safe_name).suffix.lower() != ".csv":
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="AIS archive import requires a .csv file.",
        )
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded CSV file is empty.")
    if len(content) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"CSV exceeds {max_bytes // (1024 * 1024)} MB upload limit.",
        )
    if b"\x00" in content[:4096]:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Uploaded CSV appears to contain binary NUL bytes.",
        )
    try:
        content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="AIS CSV must be UTF-8 encoded text.",
        ) from exc
    return safe_name


class SlidingWindowRateLimiter:
    """Thread-safe per-client sliding-window rate limiter for expensive endpoints."""

    def __init__(self, max_requests: int = 30, window_seconds: int = 60) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, request: Request, bucket: str) -> None:
        if os.getenv("OCEANSENTINEL_DISABLE_RATE_LIMIT", "").strip().lower() in {"1", "true", "yes"}:
            return
        client_host = request.client.host if request.client else "unknown"
        key = f"{bucket}:{client_host}"
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            q = self._hits[key]
            while q and q[0] < cutoff:
                q.popleft()
            if len(q) >= self.max_requests:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Rate limit exceeded for this endpoint. Please wait before retrying.",
                )
            q.append(now)
