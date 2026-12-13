"""Deterministic SAR ship-candidate extraction."""

from __future__ import annotations

import time
from types import SimpleNamespace
from typing import Any

import numpy as np

from src.intelligence.demo import build_demo_scene
from src.intelligence.evidence import make_evidence, weighted_score
from src.intelligence.geo import pixel_to_latlon
from src.intelligence.sar.cfar import adaptive_threshold
from src.intelligence.sar.image import (
    auto_land_mask,
    closing,
    decode_base64_image,
    label_components,
    normalise_scene,
    opening,
)
from src.intelligence.schemas import SarCandidate, SarDetectionResponse, SarSceneRequest


def _component_features(
    image: np.ndarray,
    component: dict,
) -> dict[str, Any]:
    bbox = component["bbox"]
    x, y, w, h = bbox
    local = component["mask"]
    ys, xs = np.nonzero(local)
    ys = ys + y
    xs = xs + x
    values = image[ys, xs]
    peak = float(values.max()) if values.size else 0.0
    mean = float(values.mean()) if values.size else 0.0

    margin = 5
    y0, y1 = max(0, y - margin), min(image.shape[0], y + h + margin)
    x0, x1 = max(0, x - margin), min(image.shape[1], x + w + margin)
    patch = image[y0:y1, x0:x1]
    patch_mask = np.ones(patch.shape, dtype=bool)
    patch_mask[y - y0 : y - y0 + h, x - x0 : x - x0 + w] &= ~local
    background_values = patch[patch_mask]
    background_mean = float(background_values.mean()) if background_values.size else float(image.mean())
    background_std = float(background_values.std()) if background_values.size else float(image.std())
    background_std = max(background_std, 0.005)
    snr = max(0.0, (peak - background_mean) / background_std)
    contrast = max(0.0, (peak - background_mean) / (peak + background_mean + 1e-6))

    coords = np.column_stack([xs.astype(np.float64), ys.astype(np.float64)])
    centred = coords - coords.mean(axis=0)
    covariance = np.cov(centred, rowvar=False) if len(coords) >= 3 else np.zeros((2, 2))
    eigenvalues, eigenvectors = np.linalg.eigh(np.asarray(covariance))
    major = float(max(eigenvalues[1], 0.0))
    minor = float(max(eigenvalues[0], 1e-6))
    elongation = float(np.sqrt(max(major / minor, 1.0)))
    heading = None
    if eigenvectors.size and (major > 0 or minor > 0):
        vx, vy = float(eigenvectors[0, 1]), float(eigenvectors[1, 1])
        # A ship echo only defines an axis, not a bow direction: normalise to
        # [0, 180). Correlation compares axes rather than directed headings.
        heading = (float(np.degrees(np.arctan2(vx, -vy))) + 360.0) % 180.0

    return {
        "bbox": bbox,
        "centroid": (float(coords[:, 0].mean()), float(coords[:, 1].mean())),
        "peak": peak,
        "mean": mean,
        "background_mean": background_mean,
        "background_std": background_std,
        "snr": snr,
        "contrast": contrast,
        "elongation": elongation,
        "heading": heading,
        "major_axis_px": float(w if h <= w else h),
        "minor_axis_px": float(h if h <= w else w),
    }


def _score_candidate(features: dict[str, Any], length_m: float, settings: SarSceneRequest) -> tuple[float, list[dict[str, Any]]]:
    strength = min(1.0, features["snr"] / 8.0)
    contrast = min(1.0, features["contrast"] * 2.5)
    shape = min(1.0, max(0.0, (features["elongation"] - 1.0) / 3.5))
    size_ok = 1.0 if settings.min_length_m <= length_m <= settings.max_length_m else 0.15
    area = features["bbox"][2] * features["bbox"][3]
    area_score = min(1.0, area / 24.0)

    result = weighted_score(
        [
            ("radar_contrast", 0.30, strength, f"peak SNR {features['snr']:.1f} sigma above local clutter"),
            ("local_contrast", 0.15, contrast, f"peak/background contrast {features['contrast']:.2f}"),
            ("vessel_shape", 0.20, shape, f"elongation {features['elongation']:.2f}"),
            ("plausible_size", 0.20, size_ok, f"estimated length {length_m:.1f} m"),
            ("echo_area", 0.15, area_score, f"{area} px extent"),
        ]
    )
    return result.score, [factor.model_dump() for factor in result.factors]


def detect_vessels(request: SarSceneRequest | None = None) -> SarDetectionResponse:
    """Run the full deterministic SAR pipeline and return candidates + evidence."""
    request = request or SarSceneRequest()
    started = time.perf_counter()

    demo = None
    if request.image_base64:
        raw = decode_base64_image(request.image_base64)
        bounds = request.bounds
    else:
        demo = build_demo_scene()
        raw = demo["image"]
        bounds = request.bounds or SimpleNamespace(**demo["bounds"])

    image = normalise_scene(raw)
    height, width = image.shape
    notes: list[str] = []

    if request.land_mask_base64:
        land = decode_base64_image(request.land_mask_base64) > 0.5
        if land.shape != image.shape:
            raise ValueError("land mask dimensions must match the SAR scene")
        notes.append("Land mask supplied by caller.")
    else:
        land = auto_land_mask(image)
        notes.append(
            "Land mask estimated from Otsu threshold + large-component retention; "
            "supply an authoritative mask for operational use."
        )

    threshold, clutter = adaptive_threshold(
        image,
        pfa=request.pfa,
        guard_cells=request.guard_cells,
        train_cells=request.train_cells,
    )
    detections = (image > threshold) & ~land
    # Ignore the outer 2 px: edge effects from the CFAR window are unreliable.
    detections[:2, :] = False
    detections[-2:, :] = False
    detections[:, :2] = False
    detections[:, -2:] = False
    detections = opening(detections, iterations=1)
    detections = closing(detections, iterations=1)

    components = label_components(detections, max_components=request.max_candidates * 4)
    candidates: list[SarCandidate] = []
    evidence = []

    for component in components:
        if component["area"] < 4:
            continue
        features = _component_features(image, component)
        length_m = features["major_axis_px"] * request.pixel_size_m
        width_m = features["minor_axis_px"] * request.pixel_size_m
        if length_m < request.min_length_m or length_m > request.max_length_m:
            continue
        if features["snr"] < 2.5:
            continue
        if features["elongation"] < 1.45 and component["area"] < 60:
            # Round bright specks are more consistent with clutter/sidelobes.
            continue

        score, factors = _score_candidate(features, length_m, request)
        index = len(candidates) + 1
        candidate_id = f"SAR-{request.scene_id}-{index:04d}"
        latitude = longitude = None
        if bounds is not None:
            latitude, longitude = pixel_to_latlon(
                features["centroid"][0],
                features["centroid"][1],
                width,
                height,
                bounds.south,
                bounds.west,
                bounds.north,
                bounds.east,
            )

        candidate = SarCandidate(
            id=candidate_id,
            pixel_x=round(features["centroid"][0], 2),
            pixel_y=round(features["centroid"][1], 2),
            latitude=latitude,
            longitude=longitude,
            bbox_px=[int(v) for v in features["bbox"]],
            area_px=int(component["area"]),
            peak_snr=round(features["snr"], 3),
            mean_snr=round(
                max(0.0, (features["mean"] - features["background_mean"]) / features["background_std"]), 3
            ),
            contrast=round(features["contrast"], 4),
            elongation=round(features["elongation"], 3),
            length_m=round(length_m, 1),
            width_m=round(width_m, 1),
            heading_deg=None if features["heading"] is None else round(features["heading"], 1),
            evidence_score=score,
            factors=factors,
            evidence_id="",
        )
        candidate.evidence_id = f"EV-{candidate_id}"
        candidates.append(candidate)

        evidence.append(
            make_evidence(
                candidate.evidence_id,
                "sar_detection",
                "STARFORGE SAR engine (adaptive CFAR)",
                (
                    f"Bright elongated echo near ({latitude:.4f}, {longitude:.4f}) "
                    f"estimated {length_m:.0f} m long; SNR {features['snr']:.1f}."
                )
                if latitude is not None
                else f"Bright elongated echo at pixel ({features['centroid'][0]:.0f}, {features['centroid'][1]:.0f}).",
                latitude=latitude,
                longitude=longitude,
                factors=[
                    ("radar_contrast", 0.30, min(1.0, features["snr"] / 8.0), "peak above local clutter"),
                    ("vessel_shape", 0.20, min(1.0, max(0.0, (features["elongation"] - 1.0) / 3.5)), "elongated echo"),
                    ("plausible_size", 0.20, 1.0 if request.min_length_m <= length_m <= request.max_length_m else 0.15, "length filter"),
                    ("local_contrast", 0.15, min(1.0, features["contrast"] * 2.5), "peak/background contrast"),
                    ("echo_area", 0.15, min(1.0, (features["bbox"][2] * features["bbox"][3]) / 24.0), "pixel extent"),
                ],
                refs=[f"scene:{request.scene_id}"],
                data={
                    "pixel": [candidate.pixel_x, candidate.pixel_y],
                    "area_px": candidate.area_px,
                    "bbox_px": candidate.bbox_px,
                },
            )
        )

    candidates.sort(key=lambda item: item.evidence_score, reverse=True)
    candidates = candidates[: request.max_candidates]
    keep = {candidate.evidence_id for candidate in candidates}
    evidence = [item for item in evidence if item.id in keep]

    if len(candidates) == 0:
        notes.append(
            "No candidates passed CFAR + geometry filters. This can be correct open water, "
            "or a scene with unsuitable polarisation/resolution; it is not evidence of absence."
        )

    scene_stats = {
        **clutter,
        "width": width,
        "height": height,
        "land_fraction": round(float(land.mean()), 4),
        "detection_fraction": round(float(detections.mean()), 5),
        "candidate_count": len(candidates),
        "bounds": request.bounds.model_dump() if request.bounds else (demo["bounds"] if demo else None),
        "pixel_size_m": request.pixel_size_m,
        "synthetic_demo": demo is not None,
    }
    if demo is not None:
        notes.extend(demo["notes"])

    return SarDetectionResponse(
        scene_id=request.scene_id,
        candidates=candidates,
        evidence=evidence,
        scene=scene_stats,
        processing_ms=round((time.perf_counter() - started) * 1000.0, 2),
        notes=notes,
    )
