"""AIS rule engine: deterministic kinematic and geographic rules."""

from __future__ import annotations

import math
from collections import defaultdict
from typing import Any, Iterable

from src.intelligence.evidence import make_evidence, weighted_score
from src.intelligence.geo import (
    angular_difference_deg,
    bearing_deg,
    haversine_m,
    iso_utc,
    parse_time,
    point_in_polygon,
)
from src.intelligence.schemas import (
    AisAlert,
    AisAnalysisRequest,
    AisAnalysisResponse,
    AisPoint,
    GeoFence,
    VesselTrack,
)

KNOTS_TO_MS = 0.514444


def _severity(score: float) -> str:
    if score >= 0.8:
        return "high"
    if score >= 0.6:
        return "medium"
    if score >= 0.4:
        return "low"
    return "info"


def _alert(
    *,
    vessel: VesselTrack,
    rule: str,
    summary: str,
    score: float,
    factors: list[dict[str, Any]],
    observed_at: str | None,
    latitude: float | None,
    longitude: float | None,
    refs: Iterable[str],
    alternatives: list[str],
    index: int,
) -> AisAlert:
    safe_vessel = "".join(ch if ch.isalnum() or ch in "-_" else "-" for ch in vessel.vessel_id)
    evidence_id = f"EV-AIS-{rule}-{safe_vessel}-{index}"
    return AisAlert(
        id=f"AIS-{rule}-{vessel.vessel_id}-{index}",
        vessel_id=vessel.vessel_id,
        rule=rule,
        severity=_severity(score),
        summary=summary,
        observed_at=observed_at,
        latitude=latitude,
        longitude=longitude,
        evidence_score=score,
        factors=factors,
        evidence_id=evidence_id,
        refs=list(refs),
        alternative_explanations=alternatives,
    )


def _segment_stats(points: list[AisPoint]) -> list[dict[str, Any]]:
    stats: list[dict[str, Any]] = []
    for first, second in zip(points, points[1:]):
        t1, t2 = parse_time(first.observed_at), parse_time(second.observed_at)
        hours = (t2 - t1).total_seconds() / 3600.0
        if hours <= 0:
            continue
        distance = haversine_m(first.latitude, first.longitude, second.latitude, second.longitude)
        stats.append(
            {
                "from": first,
                "to": second,
                "hours": hours,
                "distance_m": distance,
                "implied_knots": distance / (hours * 3600.0) / KNOTS_TO_MS,
                "bearing": bearing_deg(first.latitude, first.longitude, second.latitude, second.longitude),
            }
        )
    return stats


def _median(values: list[float]) -> float:
    ordered = sorted(values)
    if not ordered:
        return 0.0
    mid = len(ordered) // 2
    return ordered[mid] if len(ordered) % 2 else (ordered[mid - 1] + ordered[mid]) / 2


def _mad(values: list[float]) -> float:
    if not values:
        return 0.0
    med = _median(values)
    return _median([abs(v - med) for v in values])


def _analyse_track(
    vessel: VesselTrack,
    request: AisAnalysisRequest,
    rule_index: dict[str, int],
) -> list[AisAlert]:
    points = sorted(vessel.points, key=lambda p: parse_time(p.observed_at))
    if len(points) < 2:
        return []
    segments = _segment_stats(points)
    if not segments:
        return []

    alerts: list[AisAlert] = []

    def next_index(rule: str) -> int:
        rule_index[rule] += 1
        return rule_index[rule]

    speeds = [segment["implied_knots"] for segment in segments]
    median_speed = _median(speeds)
    mad_speed = _mad(speeds)

    # 1. Reported SOG vs kinematic SOG (speed consistency).
    for segment in segments:
        reported = segment["from"].speed_knots
        if reported is None:
            continue
        excess = segment["implied_knots"] - reported
        if excess > request.speed_tolerance_knots:
            ratio = min(2.0, segment["implied_knots"] / max(reported, 0.5))
            score, factors = weighted_score(
                [
                    ("speed_excess", 0.5, min(1.0, excess / 25.0), f"{excess:.1f} kn above reported"),
                    ("speed_ratio", 0.3, min(1.0, (ratio - 1.0) / 2.0), f"{ratio:.2f}x reported SOG"),
                    ("distance", 0.2, min(1.0, segment["distance_m"] / 20_000.0), f"{segment['distance_m']:.0f} m between fixes"),
                ]
            )
            alerts.append(
                _alert(
                    vessel=vessel,
                    rule="speed_inconsistency",
                    summary=(
                        f"Kinematic speed {segment['implied_knots']:.1f} kn over {segment['hours']:.1f} h "
                        f"is {excess:.1f} kn above reported SOG {reported:.1f} kn."
                    ),
                    score=score,
                    factors=[f.model_dump() for f in factors],
                    observed_at=iso_utc(parse_time(segment["to"].observed_at)),
                    latitude=segment["to"].latitude,
                    longitude=segment["to"].longitude,
                    refs=[
                        f"ais:{vessel.vessel_id}@{segment['from'].observed_at}",
                        f"ais:{vessel.vessel_id}@{segment['to'].observed_at}",
                    ],
                    alternatives=[
                        "AIS SOG field stale or incorrectly encoded",
                        "Position fix error at one endpoint",
                        "Vessel accelerating between reports",
                    ],
                    index=next_index("speed_inconsistency"),
                )
            )
            break

    # 2. Implausible position jump.
    fastest = max(segments, key=lambda s: s["implied_knots"])
    if fastest["implied_knots"] > 60:
        score, factors = weighted_score(
            [
                ("jump_speed", 0.6, min(1.0, fastest["implied_knots"] / 120.0), f"{fastest['implied_knots']:.1f} kn implied"),
                ("overshoot", 0.4, min(1.0, fastest["distance_m"] / 50_000.0), f"{fastest['distance_m'] / 1000:.1f} km in {fastest['hours']:.2f} h"),
            ]
        )
        alerts.append(
            _alert(
                vessel=vessel,
                rule="position_jump",
                summary=(
                    f"Implied speed {fastest['implied_knots']:.0f} kn between fixes "
                    f"({fastest['distance_m'] / 1000:.1f} km in {fastest['hours']:.2f} h) is physically implausible."
                ),
                score=score,
                factors=[f.model_dump() for f in factors],
                observed_at=iso_utc(parse_time(fastest["to"].observed_at)),
                latitude=fastest["to"].latitude,
                longitude=fastest["to"].longitude,
                refs=[f"ais:{vessel.vessel_id}@{fastest['to'].observed_at}"],
                alternatives=[
                    "MMSI reused or spoofed",
                    "Bad position fix (GPS error)",
                    "Timestamp error in the feed",
                ],
                index=next_index("position_jump"),
            )
        )

    # 3. Course inconsistency.
    for segment in segments:
        reported = segment["from"].course_deg
        if reported is None:
            continue
        delta = angular_difference_deg(segment["bearing"], reported)
        if delta > request.course_tolerance_deg and segment["distance_m"] > 2000:
            score, factors = weighted_score(
                [
                    ("course_delta", 0.6, min(1.0, delta / 180.0), f"{delta:.0f} deg between COG and track bearing"),
                    ("distance", 0.4, min(1.0, segment["distance_m"] / 20_000.0), f"{segment['distance_m']:.0f} m displacement"),
                ]
            )
            alerts.append(
                _alert(
                    vessel=vessel,
                    rule="course_inconsistency",
                    summary=(
                        f"Reported course {reported:.0f}° differs from the measured track bearing "
                        f"{segment['bearing']:.0f}° by {delta:.0f}°."
                    ),
                    score=score,
                    factors=[f.model_dump() for f in factors],
                    observed_at=iso_utc(parse_time(segment["to"].observed_at)),
                    latitude=segment["to"].latitude,
                    longitude=segment["to"].longitude,
                    refs=[f"ais:{vessel.vessel_id}@{segment['from'].observed_at}"],
                    alternatives=[
                        "Current/wind set causing drift",
                        "COG field stale",
                        "Vessel manoeuvring near the reporting interval",
                    ],
                    index=next_index("course_inconsistency"),
                )
            )
            break

    # 4. Reporting gaps.
    for segment in segments:
        if segment["hours"] >= request.gap_threshold_hours:
            hours = segment["hours"]
            underway = max(
                segment["from"].speed_knots or 0.0,
                segment["to"].speed_knots or 0.0,
                segment["implied_knots"],
            )
            score, factors = weighted_score(
                [
                    ("gap_duration", 0.6, min(1.0, hours / 24.0), f"{hours:.1f} h between reports"),
                    ("underway", 0.4, min(1.0, underway / 15.0), f"speed context {underway:.1f} kn"),
                ]
            )
            alerts.append(
                _alert(
                    vessel=vessel,
                    rule="reporting_gap",
                    summary=(
                        f"No AIS position for {hours:.1f} h between "
                        f"{iso_utc(parse_time(segment['from'].observed_at))} and "
                        f"{iso_utc(parse_time(segment['to'].observed_at))}."
                    ),
                    score=score,
                    factors=[f.model_dump() for f in factors],
                    observed_at=iso_utc(parse_time(segment["to"].observed_at)),
                    latitude=segment["to"].latitude,
                    longitude=segment["to"].longitude,
                    refs=[
                        f"ais:{vessel.vessel_id}@{segment['from'].observed_at}",
                        f"ais:{vessel.vessel_id}@{segment['to'].observed_at}",
                    ],
                    alternatives=[
                        "Left terrestrial AIS receiver coverage",
                        "Transponder off or equipment fault",
                        "Satellite AIS gap in the source feed",
                    ],
                    index=next_index("reporting_gap"),
                )
            )
            break

    # 5. Loitering: sustained low speed within a small radius.
    loiter_start = None
    loiter_points: list[AisPoint] = []
    for point in points:
        speed = point.speed_knots
        if speed is not None and speed <= request.loiter_speed_knots:
            if loiter_start is None:
                loiter_start = point
                loiter_points = [point]
            else:
                loiter_points.append(point)
        else:
            if loiter_start is not None and loiter_points:
                _append_loiter_alert(vessel, loiter_points, request, alerts, next_index)
            loiter_start = None
            loiter_points = []
    if loiter_start is not None and loiter_points:
        _append_loiter_alert(vessel, loiter_points, request, alerts, next_index)

    # 6. Circuitous route / repeated course reversal over an active window.
    if len(segments) >= 3 and median_speed >= 3.0:
        reversals = 0
        for first, second in zip(segments, segments[1:]):
            if angular_difference_deg(first["bearing"], second["bearing"]) > 120:
                reversals += 1
        if reversals >= 2:
            score, factors = weighted_score(
                [
                    ("reversals", 0.6, min(1.0, reversals / 4.0), f"{reversals} reversals >120°"),
                    ("active_speed", 0.4, min(1.0, median_speed / 12.0), f"median {median_speed:.1f} kn"),
                ]
            )
            last = segments[-1]["to"]
            alerts.append(
                _alert(
                    vessel=vessel,
                    rule="route_deviation",
                    summary=f"{reversals} course reversals greater than 120° while underway (median {median_speed:.1f} kn).",
                    score=score,
                    factors=[f.model_dump() for f in factors],
                    observed_at=iso_utc(parse_time(last.observed_at)),
                    latitude=last.latitude,
                    longitude=last.longitude,
                    refs=[f"ais:{vessel.vessel_id}@{last.observed_at}"],
                    alternatives=[
                        "Normal manoeuvring in a constrained channel",
                        "Fishing or survey pattern",
                        "Pilotage or anchoring sequence",
                    ],
                    index=next_index("route_deviation"),
                )
            )

    # 7. Geofence / protected area checks.
    for fence in request.geofences:
        inside = [p for p in points if point_in_polygon(p.latitude, p.longitude, fence.polygon)]
        if not inside:
            continue
        slow_inside = [
            p for p in inside
            if p.speed_knots is not None and p.speed_knots <= request.geofence_fishing_speed_knots
        ]
        fishing_context = vessel.category.lower() in {"fishing", "trawler", "trawlers", "longliner"}
        activity = "fishing-speed" if slow_inside else "transit-speed"
        score, factors = weighted_score(
            [
                ("inside_fence", 0.45, 1.0, f"{len(inside)} fixes inside {fence.name}"),
                ("slow_speed", 0.35, min(1.0, len(slow_inside) / max(len(inside), 1)), f"{len(slow_inside)} at <= {request.geofence_fishing_speed_knots:.0f} kn"),
                ("fishing_category", 0.20, 1.0 if fishing_context else 0.0, f"category {vessel.category}"),
            ]
        )
        last = inside[-1]
        alerts.append(
            _alert(
                vessel=vessel,
                rule="protected_area_activity",
                summary=(
                    f"{len(inside)} AIS fixes inside {fence.name} ({fence.kind}); "
                    f"movement profile is {activity}."
                ),
                score=score,
                factors=[f.model_dump() for f in factors],
                observed_at=iso_utc(parse_time(last.observed_at)),
                latitude=last.latitude,
                longitude=last.longitude,
                refs=[f"fence:{fence.id}", f"ais:{vessel.vessel_id}@{last.observed_at}"],
                alternatives=[
                    "Authorised transit or permit",
                    "Boundary/coordinate uncertainty",
                    "AIS position error near the boundary",
                ],
                index=next_index("protected_area_activity"),
            )
        )

    # 8. Vessel-specific robust speed threshold (own-history baseline).
    if len(speeds) >= 4 and mad_speed > 0:
        threshold = median_speed + 4.0 * 1.4826 * mad_speed
        spikes = [s for s in segments if s["implied_knots"] > threshold and s["implied_knots"] > median_speed * 1.8]
        if spikes:
            spike = max(spikes, key=lambda s: s["implied_knots"])
            score, factors = weighted_score(
                [
                    ("robust_z", 0.7, min(1.0, (spike["implied_knots"] - median_speed) / max(threshold - median_speed, 1e-6) / 2.0), f"above own {threshold:.1f} kn threshold"),
                    ("deviation", 0.3, min(1.0, (spike["implied_knots"] / max(median_speed, 0.5) - 1.0) / 2.0), f"{spike['implied_knots'] / max(median_speed, 0.5):.2f}x own median"),
                ]
            )
            last = spike["to"]
            alerts.append(
                _alert(
                    vessel=vessel,
                    rule="vessel_specific_speed_outlier",
                    summary=(
                        f"Speed {spike['implied_knots']:.1f} kn is an outlier against this vessel's own "
                        f"median {median_speed:.1f} kn (robust threshold {threshold:.1f} kn)."
                    ),
                    score=score,
                    factors=[f.model_dump() for f in factors],
                    observed_at=iso_utc(parse_time(last.observed_at)),
                    latitude=last.latitude,
                    longitude=last.longitude,
                    refs=[f"ais:{vessel.vessel_id}@{last.observed_at}"],
                    alternatives=[
                        "Legitimate speed change for schedule recovery",
                        "One noisy endpoint inflating the segment speed",
                    ],
                    index=next_index("vessel_specific_speed_outlier"),
                )
            )

    return alerts


def _append_loiter_alert(
    vessel: VesselTrack,
    points: list[AisPoint],
    request: AisAnalysisRequest,
    alerts: list[AisAlert],
    next_index,
) -> None:
    if len(points) < 2:
        return
    start, end = parse_time(points[0].observed_at), parse_time(points[-1].observed_at)
    hours = (end - start).total_seconds() / 3600.0
    if hours < request.loiter_min_hours:
        return
    radius = max(
        haversine_m(points[0].latitude, points[0].longitude, p.latitude, p.longitude)
        for p in points
    )
    if radius > 5000:
        return
    score, factors = weighted_score(
        [
            ("duration", 0.55, min(1.0, hours / 12.0), f"{hours:.1f} h at <= {request.loiter_speed_knots:.1f} kn"),
            ("containment", 0.25, 1.0 - min(1.0, radius / 5000.0), f"within {radius:.0f} m"),
            ("fixes", 0.20, min(1.0, len(points) / 12.0), f"{len(points)} fixes"),
        ]
    )
    alerts.append(
        _alert(
            vessel=vessel,
            rule="loitering",
            summary=(
                f"Loitering for {hours:.1f} h at <= {request.loiter_speed_knots:.1f} kn "
                f"within a {radius:.0f} m radius."
            ),
            score=score,
            factors=[f.model_dump() for f in factors],
            observed_at=iso_utc(end),
            latitude=points[-1].latitude,
            longitude=points[-1].longitude,
            refs=[f"ais:{vessel.vessel_id}@{p.observed_at}" for p in points[:3]],
            alternatives=[
                "Waiting for berth, pilot or weather",
                "Fishing or survey work",
                "Anchorage or engine repair",
            ],
            index=next_index("loitering"),
        )
    )


def analyse_ais(request: AisAnalysisRequest) -> AisAnalysisResponse:
    """Run every rule against every track and return explainable alerts."""
    alerts: list[AisAlert] = []
    evidence = []
    summaries = []
    rule_index: dict[str, int] = defaultdict(int)
    points_total = 0

    for vessel in request.tracks:
        points = sorted(vessel.points, key=lambda p: parse_time(p.observed_at))
        points_total += len(points)
        vessel_alerts = _analyse_track(vessel, request, rule_index)
        alerts.extend(vessel_alerts)
        for alert in vessel_alerts:
            evidence.append(
                make_evidence(
                    alert.evidence_id,
                    "ais_alert",
                    f"STARFORGE AIS rule engine ({alert.rule})",
                    alert.summary,
                    observed_at=alert.observed_at,
                    latitude=alert.latitude,
                    longitude=alert.longitude,
                    factors=[(f["name"], f["weight"], f["value"], f["detail"]) for f in alert.factors],
                    refs=alert.refs,
                    data={"rule": alert.rule, "severity": alert.severity, "vessel_id": vessel.vessel_id},
                )
            )

        segments = _segment_stats(points)
        span_hours = 0.0
        if points:
            span_hours = (parse_time(points[-1].observed_at) - parse_time(points[0].observed_at)).total_seconds() / 3600.0
        distance = sum(segment["distance_m"] for segment in segments)
        max_gap = max((segment["hours"] for segment in segments), default=0.0)
        summaries.append(
            {
                "vessel_id": vessel.vessel_id,
                "name": vessel.name,
                "category": vessel.category,
                "fixes": len(points),
                "span_hours": round(span_hours, 2),
                "track_distance_km": round(distance / 1000.0, 2),
                "average_speed_knots": round(
                    (distance / (span_hours * 3600.0) / KNOTS_TO_MS) if span_hours > 0 else 0.0, 2
                ),
                "max_gap_hours": round(max_gap, 2),
                "alert_count": len(vessel_alerts),
            }
        )

    alerts.sort(key=lambda item: item.evidence_score, reverse=True)
    return AisAnalysisResponse(
        tracks_analysed=len(request.tracks),
        points_analysed=points_total,
        alerts=alerts,
        evidence=evidence,
        vessel_summaries=summaries,
        notes=[
            "Rules use AIS-reported positions and times plus caller-supplied geofences.",
            "A gap or loiter is not evidence of wrongdoing; every alert lists alternative explanations.",
            "Evidence scores are transparent weights, not calibrated probabilities.",
        ],
    )
