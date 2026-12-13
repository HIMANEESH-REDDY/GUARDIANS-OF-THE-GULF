"""Image decoding, mode filtering, and connected components without ML."""

from __future__ import annotations

import base64
import io
from collections import deque

import numpy as np

try:  # OpenCV is optional; pure-numpy fallbacks keep the engine runnable.
    import cv2  # type: ignore
except Exception:  # pragma: no cover - exercised only without OpenCV
    cv2 = None

try:
    from PIL import Image  # type: ignore
except Exception:  # pragma: no cover
    Image = None


def decode_base64_image(encoded: str) -> np.ndarray:
    """Decode a base64 image to a 2-D grayscale float array in [0, 1]."""
    if "," in encoded and encoded.strip().lower().startswith("data:"):
        encoded = encoded.split(",", 1)[1]
    raw = base64.b64decode(encoded)

    if cv2 is not None:
        buf = np.frombuffer(raw, dtype=np.uint8)
        image = cv2.imdecode(buf, cv2.IMREAD_GRAYSCALE)
        if image is None:
            raise ValueError("Could not decode image bytes as a grayscale image")
        return image.astype(np.float32) / 255.0

    if Image is None:
        raise RuntimeError("No image decoder available (install opencv-python-headless or pillow)")

    try:
        with Image.open(io.BytesIO(raw)) as img:  # pragma: no cover - OpenCV present in CI
            return np.asarray(img.convert("L"), dtype=np.float32) / 255.0
    except OSError as exc:  # pragma: no cover - Pillow-only path
        raise ValueError(f"Could not decode image bytes: {exc}") from exc


def normalise_scene(image: np.ndarray) -> np.ndarray:
    """Robustly normalise intensity using scene percentiles."""
    data = np.asarray(image, dtype=np.float64)
    if data.ndim == 3:
        data = data.mean(axis=2)
    finite = data[np.isfinite(data)]
    if finite.size == 0:
        return np.zeros(data.shape, dtype=np.float64)
    lo = float(np.percentile(finite, 2))
    hi = float(np.percentile(finite, 99.5))
    if hi <= lo:
        hi = lo + 1e-6
    return np.clip((data - lo) / (hi - lo), 0.0, 1.0)


def otsu_threshold(image: np.ndarray, bins: int = 256) -> float:
    hist, edges = np.histogram(image[np.isfinite(image)], bins=bins, range=(0.0, 1.0))
    total = hist.sum()
    if total == 0:
        return 0.5
    probabilities = hist / total
    centres = (edges[:-1] + edges[1:]) / 2
    cumulative_weight = np.cumsum(probabilities)
    cumulative_mean = np.cumsum(probabilities * centres)
    total_mean = cumulative_mean[-1]
    denominator = cumulative_weight * (1 - cumulative_weight)
    denominator[denominator == 0] = 1e-12
    between = (total_mean * cumulative_weight - cumulative_mean) ** 2 / denominator
    idx = int(np.argmax(between[:-1]))
    return float(centres[idx])


def _dilate(mask: np.ndarray) -> np.ndarray:
    padded = np.pad(mask, 1, mode="constant")
    out = np.zeros_like(mask)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            out |= padded[1 + dy : 1 + dy + mask.shape[0], 1 + dx : 1 + dx + mask.shape[1]]
    return out


def _erode(mask: np.ndarray) -> np.ndarray:
    padded = np.pad(mask, 1, mode="constant", constant_values=True)
    out = np.ones_like(mask)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            out &= padded[1 + dy : 1 + dy + mask.shape[0], 1 + dx : 1 + dx + mask.shape[1]]
    return out


def opening(mask: np.ndarray, iterations: int = 1) -> np.ndarray:
    out = mask.astype(bool)
    for _ in range(iterations):
        if cv2 is not None:
            kernel = np.ones((3, 3), np.uint8)
            out = cv2.morphologyEx(out.astype(np.uint8), cv2.MORPH_OPEN, kernel).astype(bool)
        else:
            out = _dilate(_erode(out))
    return out


def closing(mask: np.ndarray, iterations: int = 1) -> np.ndarray:
    out = mask.astype(bool)
    for _ in range(iterations):
        if cv2 is not None:
            kernel = np.ones((3, 3), np.uint8)
            out = cv2.morphologyEx(out.astype(np.uint8), cv2.MORPH_CLOSE, kernel).astype(bool)
        else:
            out = _erode(_dilate(out))
    return out


def auto_land_mask(image: np.ndarray, min_fraction: float = 0.005) -> np.ndarray:
    """Provisional land mask from Otsu threshold + large-component retention.

    SAR water is generally dark and land bright. Ships are bright too, so only
    components larger than ``min_fraction`` of the scene are kept as land.
    Callers can always supply an authoritative mask instead.
    """
    threshold = otsu_threshold(image)
    bright = image > max(threshold, 0.45)
    opened = opening(bright, iterations=2)
    components = label_components(opened)
    mask = np.zeros(image.shape, dtype=bool)
    min_area = max(64, int(image.size * min_fraction))
    for component in components:
        if component["area"] >= min_area:
            mask[component["slice"]] |= component["mask"]
    return mask


def label_components(mask: np.ndarray, max_components: int = 5000) -> list[dict]:
    """Label connected components, returning area, bbox, centroid, and mask."""
    binary = mask.astype(np.uint8)
    if cv2 is not None:
        count, labels, stats, centroids = cv2.connectedComponentsWithStats(binary, connectivity=8)
        out: list[dict] = []
        for index in range(1, min(count, max_components + 1)):
            x, y, w, h, area = stats[index]
            if area <= 0:
                continue
            component = labels == index
            out.append(
                {
                    "area": int(area),
                    "bbox": [int(x), int(y), int(w), int(h)],
                    "centroid": (float(centroids[index][0]), float(centroids[index][1])),
                    "slice": (slice(int(y), int(y + h)), slice(int(x), int(x + w))),
                    "mask": component[int(y) : int(y + h), int(x) : int(x + w)],
                }
            )
        return out

    height, width = binary.shape
    seen = np.zeros_like(binary, dtype=bool)
    out = []
    for y in range(height):  # pragma: no cover - OpenCV present in CI
        for x in range(width):
            if binary[y, x] == 0 or seen[y, x]:
                continue
            queue = deque([(y, x)])
            seen[y, x] = True
            pixels = []
            while queue:
                cy, cx = queue.popleft()
                pixels.append((cy, cx))
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < height and 0 <= nx < width and binary[ny, nx] and not seen[ny, nx]:
                            seen[ny, nx] = True
                            queue.append((ny, nx))
            if len(pixels) < 2:
                continue
            ys = [p[0] for p in pixels]
            xs = [p[1] for p in pixels]
            y0, y1 = min(ys), max(ys) + 1
            x0, x1 = min(xs), max(xs) + 1
            local = np.zeros((y1 - y0, x1 - x0), dtype=bool)
            for py, px in pixels:
                local[py - y0, px - x0] = True
            out.append(
                {
                    "area": len(pixels),
                    "bbox": [x0, y0, x1 - x0, y1 - y0],
                    "centroid": (float(np.mean(xs)), float(np.mean(ys))),
                    "slice": (slice(y0, y1), slice(x0, x1)),
                    "mask": local,
                }
            )
            if len(out) >= max_components:
                return out
    return out
