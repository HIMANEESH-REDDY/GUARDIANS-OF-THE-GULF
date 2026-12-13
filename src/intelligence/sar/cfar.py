"""Adaptive CFAR thresholding with a gamma-derived false-alarm factor.

Implementation: an order-statistic (median) estimate of the local clutter
background (OS-CFAR), a robust local noise estimate (MAD), and a threshold
multiplier derived from the requested probability of false alarm. The median
background is resistant to ship pixels contaminating the reference window,
which is the main failure mode of plain cell-averaging CFAR on large targets.

No learned parameters are involved. The gamma factor is the exponential-tail
quantile -ln(Pfa); for multi-look clutter the median/MAD terms keep the
threshold adaptive.
"""

from __future__ import annotations

import math

import numpy as np

try:  # OpenCV is optional; a mean/std fallback keeps the engine usable.
    import cv2  # type: ignore
except Exception:  # pragma: no cover
    cv2 = None


def _integral(image: np.ndarray) -> np.ndarray:
    return np.pad(image.cumsum(axis=0).cumsum(axis=1), ((1, 0), (1, 0)), mode="constant")


def _window_sum(integral: np.ndarray, y0, y1, x0, x1):
    return integral[y1, x1] - integral[y0, x1] - integral[y1, x0] + integral[y0, x0]


def _mean_std_background(image: np.ndarray, radius: int) -> tuple[np.ndarray, np.ndarray]:
    height, width = image.shape
    integral = _integral(image)
    integral_sq = _integral(image**2)
    ys, xs = np.mgrid[0:height, 0:width]
    y0 = np.clip(ys - radius, 0, height)
    y1 = np.clip(ys + radius + 1, 0, height)
    x0 = np.clip(xs - radius, 0, width)
    x1 = np.clip(xs + radius + 1, 0, width)
    total = _window_sum(integral, y0, y1, x0, x1)
    total_sq = _window_sum(integral_sq, y0, y1, x0, x1)
    area = np.maximum((y1 - y0) * (x1 - x0), 1)
    mean = total / area
    variance = np.maximum(total_sq / area - mean**2, 0.0)
    return mean, np.sqrt(variance)


def _median_filter(image: np.ndarray, size: int) -> np.ndarray:
    if cv2 is not None:
        quantised = np.clip(image * 255.0, 0, 255).astype(np.uint8)
        filtered = cv2.medianBlur(quantised, size)
        return filtered.astype(np.float64) / 255.0
    mean, _ = _mean_std_background(image, max(1, size // 2))
    return mean


def adaptive_threshold(
    image: np.ndarray,
    *,
    pfa: float = 1e-4,
    guard_cells: int = 6,
    train_cells: int = 10,
) -> tuple[np.ndarray, dict[str, float]]:
    """Return a per-pixel detection threshold and scene clutter statistics.

    ``image`` is a 2-D float array normalised to roughly [0, 1] (values above 1
    are allowed for very bright targets). ``guard_cells``/``train_cells`` size
    the reference window; the median filter spans the full guard+training ring.
    """
    if image.ndim != 2:
        raise ValueError("CFAR expects a 2-D image")
    guard_cells = max(1, guard_cells)
    train_cells = max(2, train_cells)

    size = 2 * (guard_cells + train_cells) + 1
    if size % 2 == 0:
        size += 1
    background = _median_filter(image, size)

    residual = image - background
    # A global robust noise estimate is used instead of a local MAD because the
    # target itself inflates any local spread window smaller than the target.
    median_residual = float(np.median(residual))
    noise_global = 1.4826 * float(np.median(np.abs(residual - median_residual)))
    noise = np.maximum(noise_global, 0.01)
    # Exponential/gamma tail factor for the requested Pfa; bounded so a
    # mis-specified Pfa cannot produce a degenerate all-or-nothing mask.
    factor = min(12.0, max(2.5, -math.log(max(pfa, 1e-12))))
    threshold = background + factor * noise
    threshold = np.maximum(threshold, background * 1.8)

    mean_cv = float(noise / max(float(np.mean(background)), 1e-6))
    stats = {
        "clutter_mean": float(np.nanmean(image)),
        "clutter_std": float(np.nanstd(image)),
        "threshold_median": float(np.nanmedian(threshold)),
        "threshold_p95": float(np.nanpercentile(threshold, 95)),
        "mean_cv": round(min(mean_cv, 10.0), 4),
        "pfa": float(pfa),
        "false_alarm_factor": round(factor, 4),
        "guard_cells": float(guard_cells),
        "train_cells": float(train_cells),
        "cfar_variant": "OS-CFAR median background + robust MAD noise + gamma tail factor",
    }
    return threshold, stats
