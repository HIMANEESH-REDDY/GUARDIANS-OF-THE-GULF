from pathlib import Path
import numpy as np

def load_image(path: Path):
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
            arr = np.asarray(Image.open(path))
        except Exception as exc:
            raise ValueError(f"Could not read image: {exc}") from exc

    arr = np.asarray(arr)
    if arr.ndim == 3:
        # Convert RGB-like arrays to intensity; for multi-band imagery use first 3 bands.
        if arr.shape[-1] in (3, 4):
            arr = arr[..., :3].astype(np.float32).mean(axis=-1)
        elif arr.shape[0] in (3, 4):
            arr = arr[:3].astype(np.float32).mean(axis=0)
        else:
            arr = arr[0]
    if arr.ndim != 2:
        raise ValueError("Expected a single 2-D SAR intensity image or RGB preview.")
    arr = arr.astype(np.float32)
    finite = np.isfinite(arr)
    if not finite.any():
        raise ValueError("Image contains no finite pixel values.")
    fill = float(np.nanmedian(arr[finite]))
    arr = np.nan_to_num(arr, nan=fill, posinf=fill, neginf=fill)
    if arr.shape[0] < 16 or arr.shape[1] < 16:
        raise ValueError("Image is too small; minimum dimension is 16 pixels.")
    return arr

def _box_mean(a, radius):
    # Integral-image box mean with clipped boundaries.
    padded = np.pad(a, ((radius, radius), (radius, radius)), mode="reflect")
    integral = np.pad(padded, ((1, 0), (1, 0)), mode="constant").cumsum(0).cumsum(1)
    size = 2 * radius + 1
    h, w = a.shape
    y0 = np.arange(h)[:, None]
    x0 = np.arange(w)[None, :]
    y1, x1 = y0 + size, x0 + size
    sums = integral[y1, x1] - integral[y0, x1] - integral[y1, x0] + integral[y0, x0]
    return sums / float(size * size)

def cfar_candidates(image, sigma_threshold=3.8, guard_radius=3,
                    background_radius=12, min_area_px=3, max_area_px=2000):
    """
    Experimental local-background CFAR-like bright-target proposal detector.
    This is NOT a trained SAR vessel classifier and is not operationally validated.
    """
    raw = image.astype(np.float32)
    # Sentinel-1 backscatter is often supplied in dB (negative values are valid).
    # Convert dB to linear power before local-background analysis.
    if float(np.nanmin(raw)) < 0:
        x = np.power(10.0, np.clip(raw, -80.0, 40.0) / 10.0).astype(np.float32)
    else:
        x = np.maximum(raw, 0).astype(np.float32)
    # Work in log intensity to reduce dynamic range.
    x = np.log1p(x)
    local_mean = _box_mean(x, background_radius)
    local_sq = _box_mean(x * x, background_radius)
    local_var = np.maximum(local_sq - local_mean * local_mean, 1e-8)
    local_std = np.sqrt(local_var)
    # Exclude the immediate target neighbourhood approximately by smoothing a guard window.
    guard_mean = _box_mean(x, guard_radius)
    guard_sq = _box_mean(x * x, guard_radius)
    guard_std = np.sqrt(np.maximum(guard_sq - guard_mean * guard_mean, 1e-8))
    score = (x - local_mean) / np.maximum(local_std, 1e-4)
    # Candidate pixels are bright relative to their surrounding background.
    mask = (score >= sigma_threshold) & (x >= guard_mean + 0.5 * guard_std)
    h, w = mask.shape
    seen = np.zeros(mask.shape, dtype=bool)
    detections = []
    for y in range(h):
        xs = np.flatnonzero(mask[y] & ~seen[y])
        for x0 in xs:
            if seen[y, x0]:
                continue
            stack = [(int(y), int(x0))]
            seen[y, x0] = True
            pixels = []
            while stack:
                cy, cx = stack.pop()
                pixels.append((cy, cx))
                for ny, nx in ((cy-1,cx),(cy+1,cx),(cy,cx-1),(cy,cx+1)):
                    if 0 <= ny < h and 0 <= nx < w and mask[ny,nx] and not seen[ny,nx]:
                        seen[ny,nx] = True
                        stack.append((ny,nx))
            area = len(pixels)
            if min_area_px <= area <= max_area_px:
                py = float(np.mean([p[0] for p in pixels]))
                px = float(np.mean([p[1] for p in pixels]))
                ys = [p[0] for p in pixels]; xx = [p[1] for p in pixels]
                confidence = float(1.0 / (1.0 + np.exp(-np.clip((np.mean([score[p] for p in pixels]) - sigma_threshold) / 2, -30, 30))))
                detections.append({
                    "pixel_x": px, "pixel_y": py,
                    "bbox": [int(min(xx)), int(min(ys)), int(max(xx)), int(max(ys))],
                    "confidence": confidence, "area_pixels": area,
                    "peak_score": float(max(score[p] for p in pixels))
                })
    return detections
