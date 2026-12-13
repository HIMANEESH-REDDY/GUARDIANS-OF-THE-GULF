"""Deterministic SAR/AIS correlation with explicit uncertainty."""

from __future__ import annotations

from typing import Any

from src.intelligence.evidence import make_evidence, weighted_score
from src.intelligence.geo import (
    angular_difference_deg,
    haversine_m,
    interpolate_position,
    iso_utc,
    parse_time,
    point_in_polygon,
)
from src.intelligence.schemas import (
    FusionCandidate,
    FusionRequest,
    FusionResponse,
    SarCandidate,
    VesselTrack,
)

KNOTS_TO_MS = 0.514444


def _position_at(
    track: VesselTrack,
    at,
    base_uncertainty_m: float,
    max_time_delta_minutes: float,
) -> dict[str, Any] | None:
    points = sorted(track.points, key=lambda p: parse_time(p.observed_at))
    if not points:
        return None
    max_delta_s = max_time_delta_minutes * 60.0

    for first, second in zip(points, points[1:]):
        t1, t2 = parse_time(first.observed_at), parse_time(second.observed_at)
        if t1 <= at <= t2:
            interpolated = interpolate_position(
                first.latitude, first.longitude, t1,
                second.latitude, second.longitude, t2,
                at,
            )
            if interpolated is None:
                continue
            lat, lon, segment_uncertainty = interpolated
            speed = first.speed_knots or second.speed_knots or 0.0
            uncertainty = (
                base_uncertainty_m
                + (first.accuracy_m or 0.0)
                + segment_uncertainty
                + speed * KNOTS_TO_MS * min((at - t1).total_seconds(), (t2 - at).total_seconds())
            )
            course = first.course_deg if first.course_deg is not None else second.course_deg
            return {
                "latitude": lat,
                "longitude": lon,
                "uncertainty_m": min(uncertainty, 50_000.0),
                "time_delta_minutes": 0.0,
                "course_deg": course,
                "time": at,
                "interpolated": True,
            }

    nearest = min(points, key=lambda p: abs((parse_time(p.observed_at) - at).total_seconds()))
    delta_s = (parse_time(nearest.observed_at) - at).total_seconds()
    if abs(delta_s) > max_delta_s:
        return None
    speed = nearest.speed_knots or 0.0
    uncertainty = (
        base_uncertainty_m
        + (nearest.accuracy_m or 0.0)
        + speed * KNOTS_TO_MS * abs(delta_s)
    )
    return {
        "latitude": nearest.latitude,
        "longitude": nearest.longitude,
        "uncertainty_m": min(uncertainty, 50_000.0),
        "time_delta_minutes": abs(delta_s) / 60.0,
        "course_deg": nearest.course_deg,
        "time": parse_time(nearest.observed_at),
        "interpolated": False,
    }


def _trajectory_check(candidate: SarCandidate, position: dict[str, Any], at) -> tuple[bool | None, float]:
    if candidate.heading_deg is None or position.get("course_deg") is None:
        return None, 0.0
    # SAR shape gives an axis, not a bow direction.
    delta = abs(((candidate.heading_deg - float(position["course_deg"]) + 90.0) % 180.0) - 90.0)
    if delta <= 20:
        return True, 1.0
    if delta <= 45:
        return True, 0.7
    if delta <= 75:
        return False, 0.35
    return False, 0.0


def correlate(request: FusionRequest) -> FusionResponse:
    """Match every SAR candidate to at most one AIS track and explain the result."""
    scene_time_text = request.observed_at
    if scene_time_text:
        scene_time = parse_time(scene_time_text)
    else:
        all_times = [parse_time(p.observed_at) for track in request.tracks for p in track.points]
        scene_time = max(all_times) if all_times else None
        scene_time_text = iso_utc(scene_time) if scene_time else None

    results: list[FusionCandidate] = []
    evidence = []

    for candidate in request.candidates:
        matches: list[dict[str, Any]] = []
        if scene_time is not None and candidate.latitude is not None and candidate.longitude is not None:
            for track in request.tracks:
                position = _position_at(
                    track,
                    scene_time,
                    request.base_uncertainty_m,
                    request.max_time_delta_minutes,
                )
                if position is None:
                    continue
                distance = haversine_m(
                    candidate.latitude,
                    candidate.longitude,
                    position["latitude"],
                    position["longitude"],
                )
                gate = max(request.match_radius_m, position["uncertainty_m"])
                if distance > gate:
                    continue
                consistent, trajectory_value = _trajectory_check(candidate, position, scene_time)
                temporal = max(0.0, 1.0 - position["time_delta_minutes"] / request.max_time_delta_minutes)
                spatial = max(0.0, 1.0 - distance / max(gate, 1.0))
                score, factors = weighted_score(
                    [
                        ("spatial", 0.50, spatial, f"{distance:.0f} m from AIS fix (gate {gate:.0f} m)"),
                        ("temporal", 0.20, temporal, f"{position['time_delta_minutes']:.0f} min from scene time"),
                        ("trajectory", 0.20, trajectory_value, "candidate heading vs AIS course"),
                        ("uncertainty", 0.10, min(1.0, position["uncertainty_m"] / max(gate, 1.0)), f"position uncertainty {position['uncertainty_m']:.0f} m"),
                    ]
                )
                matches.append(
                    {
                        "track": track,
                        "position": position,
                        "distance": distance,
                        "gate": gate,
                        "consistent": consistent,
                        "score": score,
                        "factors": [f.model_dump() for f in factors],
                    }
                )
        matches.sort(key=lambda item: (item["score"], -item["distance"]), reverse=True)

        in_fence = [
            fence for fence in request.geofences
            if candidate.latitude is not None
            and candidate.longitude is not None
            and point_in_polygon(candidate.latitude, candidate.longitude, fence.polygon)
        ]

        if not matches:
            status = "unmatched"
            score, factors = weighted_score(
                [
                    ("detection_strength", 0.55, candidate.evidence_score, f"SAR evidence score {candidate.evidence_score:.2f}"),
                    ("no_ais_correlation", 0.30, 1.0, "no AIS track inside the space/time gate"),
                    ("protected_context", 0.15, 1.0 if in_fence else 0.0, "inside a named protected area" if in_fence else "outside named areas"),
                ]
            )
            explanation = (
                "The SAR candidate has no AIS track inside the configured space/time gate. "
                "This is a correlation gap, not proof of wrongdoing."
            )
            alternatives = [
                "AIS not transmitting, switched off, or not received",
                "Transponder fault or antenna shadowing",
                "SAR false alarm (clutter, sidelobe, or small craft)",
                "AIS feed latency or missing satellite AIS coverage",
            ]
            evidence_id = f"EV-FUSION-{candidate.id}"
            results.append(
                FusionCandidate(
                    candidate_id=candidate.id,
                    status=status,
                    latitude=candidate.latitude,
                    longitude=candidate.longitude,
                    in_protected_area=bool(in_fence),
                    protected_area_names=[f.name for f in in_fence],
                    evidence_score=score,
                    factors=[factor.model_dump() for factor in factors],
                    explanation=explanation,
                    alternatives=alternatives,
                    evidence_id=evidence_id,
                    refs=[candidate.evidence_id],
                )
            )
        else:
            best = matches[0]
            # More than one AIS track inside its own uncertainty gate means the
            # correlation is genuinely ambiguous, even if one track is nearer.
            ambiguous = len(matches) > 1
            status = "ambiguous" if ambiguous else "matched"
            score, factors = weighted_score(
                [
                    ("match_quality", 0.45, best["score"], "combined spatial/temporal/trajectory score"),
                    ("detection_strength", 0.20, candidate.evidence_score, "SAR echo strength"),
                    ("separation", 0.20, 0.0 if ambiguous else 1.0, "distinct from other AIS tracks" if not ambiguous else "another AIS track is comparably close"),
                    ("protected_context", 0.15, 1.0 if in_fence else 0.0, "inside a named protected area" if in_fence else "outside named areas"),
                ]
            )
            if ambiguous:
                explanation = (
                    f"Candidate correlates with {best['track'].name or best['track'].vessel_id} at "
                    f"{best['distance']:.0f} m, but at least one other AIS track is comparably close. "
                    "The match is ambiguous."
                )
                alternatives = [
                    "Two vessels in close proximity",
                    "AIS position error",
                    "SAR geolocation error",
                ]
            else:
                explanation = (
                    f"Candidate correlates with {best['track'].name or best['track'].vessel_id} "
                    f"at {best['distance']:.0f} m and {best['position']['time_delta_minutes']:.0f} min "
                    f"from the scene time."
                )
                alternatives = [
                    "Coincidental nearby vessel",
                    "SAR geolocation offset",
                    "AIS position error within the uncertainty gate",
                ]
            evidence_id = f"EV-FUSION-{candidate.id}"
            results.append(
                FusionCandidate(
                    candidate_id=candidate.id,
                    status=status,
                    latitude=candidate.latitude,
                    longitude=candidate.longitude,
                    vessel_id=best["track"].vessel_id,
                    vessel_name=best["track"].name,
                    distance_m=round(best["distance"], 1),
                    uncertainty_m=round(best["position"]["uncertainty_m"], 1),
                    time_delta_minutes=round(best["position"]["time_delta_minutes"], 1),
                    trajectory_consistent=best["consistent"],
                    in_protected_area=bool(in_fence),
                    protected_area_names=[f.name for f in in_fence],
                    evidence_score=score,
                    factors=[factor.model_dump() for factor in factors],
                    explanation=explanation,
                    alternatives=alternatives,
                    evidence_id=evidence_id,
                    refs=[
                        candidate.evidence_id,
                        f"ais:{best['track'].vessel_id}@{iso_utc(best['position']['time'])}",
                        *([f"fence:{f.id}" for f in in_fence]),
                    ],
                )
            )

        item = results[-1]
        evidence.append(
            make_evidence(
                item.evidence_id,
                "fusion",
                "STARFORGE deterministic correlation engine",
                item.explanation,
                observed_at=scene_time_text,
                latitude=item.latitude,
                longitude=item.longitude,
                factors=[(f["name"], f["weight"], f["value"], f["detail"]) for f in item.factors],
                refs=item.refs,
                data={"status": item.status, "vessel_id": item.vessel_id},
            )
        )

    matched = sum(1 for item in results if item.status == "matched")
    ambiguous = sum(1 for item in results if item.status == "ambiguous")
    unmatched = sum(1 for item in results if item.status == "unmatched")

    notes = [
        "A match means the SAR echo and AIS report are compatible in space and time; it does not prove identity.",
        "An unmatched SAR candidate is a correlation gap, not evidence of illegal activity.",
        "Uncertainty grows with time since the nearest AIS fix and with reported speed.",
    ]
    if unmatched:
        notes.append(
            f"{unmatched} candidate(s) have no AIS correlation. Check satellite AIS coverage and AIS gaps before drawing conclusions."
        )

    return FusionResponse(
        scene_id=request.scene_id,
        candidates=results,
        matched_candidates=matched,
        ambiguous_candidates=ambiguous,
        unmatched_candidates=unmatched,
        evidence=evidence,
        notes=notes,
    )
