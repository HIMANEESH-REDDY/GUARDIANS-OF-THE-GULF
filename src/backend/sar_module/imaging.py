"""SAR image loading and deterministic local-background candidate proposals."""

from __future__ import annotations

from collections import deque
from pathlib import Path

import numpy as np


def load_image(path: Path) -> np.ndarray:
    """Load a TIFF or common image into a finite single-channel float32 intensity array."""
    suffix = path.suffix.lower()
    if suffix in {".tif", ".tiff"}:
        try:
            import tifffile

            arr = tifffile.imread(path)
        except Exception as exc:
            raise ValueError(f"Could not read TIFF image: {exc}") from exc
    else:
        try:
            from PIL import Image

            with Image.open(path) as image:
                arr = np.asarray(image)
        except Exception as exc:
            raise ValueError(f"Could not read image: {exc}") from exc

    arr = np.asarray(arr)
    if arr.ndim == 3:
        if arr.shape[-1] in (3, 4):
            arr = arr[..., :3].astype(np.float32).mean(axis=-1)
        elif arr.shape[0] in (3, 4):
            arr = arr[:3].astype(np.float32).mean(axis=0)
        else:
            raise ValueError("Unsupported multi-band image layout; provide a single SAR intensity band.")
    if arr.ndim != 2:
        raise ValueError("Expected a single 2-D SAR intensity image or RGB preview.")
    arr = arr.astype(np.float32, copy=False)
    finite = np.isfinite(arr)
    if not finite.any():
        raise ValueError("Image contains no finite pixel values.")
    fill = float(np.nanmedian(arr[finite]))
    arr = np.nan_to_num(arr, nan=fill, posinf=fill, neginf=fill)
    if arr.shape[0] < 16 or arr.shape[1] < 16:
        raise ValueError("Image is too small; minimum dimension is 16 pixels.")
    return arr


def _box_mean(array: np.ndarray, radius: int) -> np.ndarray:
    """Integral-image box mean with reflected boundaries."""
    if radius < 0:
        raise ValueError("Window radius cannot be negative.")
    if radius == 0:
        return array.astype(np.float32, copy=False)
    padded = np.pad(array, ((radius, radius), (radius, radius)), mode="reflect")
    integral = np.pad(
        padded.cumsum(axis=0, dtype=np.float64).cumsum(axis=1, dtype=np.float64),
        ((1, 0), (1, 0)),
        mode="constant",
    )
    size = 2 * radius + 1
    height, width = array.shape
    y0 = np.arange(height)[:, None]
    x0 = np.arange(width)[None, :]
    y1, x1 = y0 + size, x0 + size
    sums = (
        integral[y1, x1]
        - integral[y0, x1]
        - integral[y1, x0]
        + integral[y0, x0]
    )
    return (sums / float(size * size)).astype(np.float32)


def _components(mask: np.ndarray):
    """Yield 8-connected components as (area, x_min, y_min, x_max, y_max, ys, xs)."""
    try:
        import cv2

        count, labels, stats, centroids = cv2.connectedComponentsWithStats(
            mask.astype(np.uint8), connectivity=8
        )
        for label in range(1, count):
            x, y, width, height, area = [int(v) for v in stats[label]]
            if area <= 0:
                continue
            ys, xs = np.nonzero(labels[y : y + height, x : x + width] == label)
            yield (
                area,
                x,
                y,
                x + width - 1,
                y + height - 1,
                ys + y,
                xs + x,
            )
        return
    except ImportError:
        pass

    if int(mask.sum()) > 1_000_000:
        raise ValueError(
            "Too many candidate pixels for the pure-Python component fallback; install opencv-python-headless."
        )
    height, width = mask.shape
    seen = np.zeros(mask.shape, dtype=bool)
    ys_all, xs_all = np.nonzero(mask)
    for start_y, start_x in zip(ys_all.tolist(), xs_all.tolist()):
        if seen[start_y, start_x]:
            continue
        queue = deque([(start_y, start_x)])
        seen[start_y, start_x] = True
        ys: list[int] = []
        xs: list[int] = []
        while queue:
            y, x = queue.popleft()
            ys.append(y)
            xs.append(x)
            for ny in range(max(0, y - 1), min(height, y + 2)):
                for nx in range(max(0, x - 1), min(width, x + 2)):
                    if mask[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        queue.append((ny, nx))
        yield len(xs), min(xs), min(ys), max(xs), max(ys), np.asarray(ys), np.asarray(xs)


def cfar_candidates(
    image: np.ndarray,
    sigma_threshold: float = 3.8,
    guard_radius: int = 5,
    background_radius: int = 24,
    min_area_px: int = 3,
    max_area_px: int = 2000,
    max_candidates: int = 500,
) -> list[dict]:
    """
    Produce bright-target proposals using a local background ring.

    This is deterministic CFAR-like preprocessing, not a trained ship classifier.
    Returned scores are relative proposal scores and are not calibrated probabilities.
    """
    if not (1.5 <= float(sigma_threshold) <= 12.0):
        raise ValueError("sigma_threshold must be between 1.5 and 12.")
    if guard_radius < 1 or background_radius <= guard_radius:
        raise ValueError("background_radius must be larger than guard_radius >= 1.")
    if min_area_px < 1 or max_area_px < min_area_px:
        raise ValueError("Candidate area limits are invalid.")
    if not 1 <= max_candidates <= 5000:
        raise ValueError("max_candidates must be between 1 and 5000.")

    raw = np.asarray(image, dtype=np.float32)
    if raw.ndim != 2 or raw.size == 0:
        raise ValueError("CFAR expects a non-empty 2-D intensity array.")
    if float(np.nanmin(raw)) < 0.0:
        linear = np.power(10.0, np.clip(raw, -80.0, 40.0) / 10.0).astype(np.float32)
    else:
        linear = np.maximum(raw, 0.0).astype(np.float32)
    transformed = np.log1p(linear)

    outer_mean = _box_mean(transformed, background_radius)
    outer_sq = _box_mean(transformed * transformed, background_radius)
    guard_mean = _box_mean(transformed, guard_radius)
    guard_sq = _box_mean(transformed * transformed, guard_radius)

    outer_area = float((2 * background_radius + 1) ** 2)
    guard_area = float((2 * guard_radius + 1) ** 2)
    ring_area = outer_area - guard_area
    if ring_area <= 0:
        raise ValueError("Background ring has no usable pixels.")
    ring_mean = (outer_mean * outer_area - guard_mean * guard_area) / ring_area
    ring_sq = (outer_sq * outer_area - guard_sq * guard_area) / ring_area
    ring_var = np.maximum(ring_sq - ring_mean * ring_mean, 1e-8)
    ring_std = np.sqrt(ring_var)
    score = (transformed - ring_mean) / np.maximum(ring_std, 1e-4)

    # A second guard-window check suppresses isolated numerical spikes and some local clutter.
    guard_std = np.sqrt(np.maximum(guard_sq - guard_mean * guard_mean, 1e-8))
    mask = (score >= sigma_threshold) & (
        transformed >= guard_mean + 0.5 * guard_std
    )

    detections: list[dict] = []
    for area, x_min, y_min, x_max, y_max, ys, xs in _components(mask):
        if area < min_area_px or area > max_area_px:
            continue
        component_scores = score[ys, xs]
        mean_score = float(np.mean(component_scores))
        peak_score = float(np.max(component_scores))
        relative_score = float(
            1.0 / (1.0 + np.exp(-np.clip((mean_score - sigma_threshold) / 2.0, -30, 30)))
        )
        detections.append(
            {
                "pixel_x": float(np.mean(xs)),
                "pixel_y": float(np.mean(ys)),
                "bbox": [int(x_min), int(y_min), int(x_max), int(y_max)],
                "confidence": relative_score,
                "relative_score": relative_score,
                "area_pixels": int(area),
                "mean_score": mean_score,
                "peak_score": peak_score,
            }
        )
    detections.sort(key=lambda item: item["relative_score"], reverse=True)
    return detections[:max_candidates]
