"""Initial synthetic vessel seeding scored dynamically by the real ML pipeline."""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any

from src.backend.ml_service import OceanSentinelMLService
from src.backend.repository import MaritimeRepository
from src.backend.schemas import (
    ReviewItemSchema,
    ScoredVesselResult,
    TrackPointSchema,
    VesselCategory,
    VesselFeatureInput,
    VesselObservationSchema,
)

SEED_SOURCE = "OceanSentinel Backend Seed (synthetic behavioral profiles)"

# Curated synthetic maritime profiles in the Gulf / Indian Ocean shipping corridors.
# All records are explicitly flagged synthetic=True and scored by the trained model at startup.
_SEED_PROFILES: list[dict[str, Any]] = [
    {
        "id": "os-vessel-1",
        "name": "GULF HORIZON",
        "category": "tanker",
        "flag": "AE",
        "latitude": 25.35,
        "longitude": 55.12,
        "speedKnots": 11.4,
        "courseDeg": 118.0,
        "headingDeg": 119.0,
        "ageMinutes": 14,
        "features": {
            "mmsi": "470100211",
            "vessel_class": "tanker",
            "is_fishing": False,
            "ais_shipname": "GULF HORIZON",
            "registry_shipname": "GULF HORIZON",
            "ais_imo": "9411022",
            "registry_imo": "9411022",
            "ais_callsign": "A6GH1",
            "registry_callsign": "A6GH1",
            "best_flag": "ARE",
            "ais_flag": "ARE",
            "registry_flag": "ARE",
            "top_port": "JEBEL ALI",
            "top_port_state": "ARE",
            "hours": 420.0,
            "positions": 1480.0,
            "active_hours": 395.0,
            "active_positions": 1410.0,
            "average_voyage_duration_hours": 84.0,
            "number_voyages": 5.0,
            "gaps_count": 1.0,
            "disabling_over_12_hours": 0.0,
            "disabling_over_24_hours": 0.0,
            "overlap_hours_multinames": 0.0,
            "number_encounters": 0.0,
        },
    },
    {
        "id": "os-vessel-2",
        "name": "SILK ROUTE",
        "category": "cargo",
        "flag": "SG",
        "latitude": 7.45,
        "longitude": 78.65,
        "speedKnots": 12.8,
        "courseDeg": 274.0,
        "headingDeg": 272.0,
        "ageMinutes": 540,  # ~9h gap
        "gapAfterIdx": 8,
        "features": {
            "mmsi": "563019482",
            "vessel_class": "cargo",
            "is_fishing": False,
            "ais_shipname": "SILK ROUTE",
            "registry_shipname": "SILK ROUTE II",
            "ais_imo": "9328811",
            "registry_imo": "9328811",
            "ais_callsign": "9VSR2",
            "registry_callsign": "9VSR2",
            "best_flag": "SGP",
            "ais_flag": "SGP",
            "registry_flag": "SGP",
            "top_port": "COLOMBO",
            "top_port_state": "LKA",
            "hours": 310.0,
            "positions": 420.0,
            "active_hours": 145.0,
            "active_positions": 210.0,
            "average_voyage_duration_hours": 72.0,
            "number_voyages": 4.0,
            "gaps_count": 19.0,
            "disabling_over_12_hours": 2.0,
            "disabling_over_24_hours": 1.0,
            "overlap_hours_multinames": 18.0,
            "number_encounters": 3.0,
        },
    },
    {
        "id": "os-vessel-3",
        "name": "DEEP HARVEST",
        "category": "fishing",
        "flag": "IN",
        "latitude": 10.85,
        "longitude": 74.92,
        "speedKnots": 4.6,
        "courseDeg": 205.0,
        "headingDeg": None,
        "ageMinutes": 42,
        "features": {
            "mmsi": "419204881",
            "vessel_class": "trawlers",
            "is_fishing": True,
            "ais_shipname": "DEEP HARVEST",
            "registry_shipname": "DEEP HARVEST",
            "ais_imo": "8914401",
            "registry_imo": "8914401",
            "best_flag": "IND",
            "ais_flag": "IND",
            "registry_flag": "IND",
            "top_port": "KOCHI",
            "top_port_state": "IND",
            "hours": 612.0,
            "positions": 1890.0,
            "active_hours": 510.0,
            "active_positions": 1620.0,
            "average_voyage_duration_hours": 122.0,
            "number_voyages": 5.0,
            "gaps_count": 6.0,
            "disabling_over_12_hours": 0.0,
            "disabling_over_24_hours": 0.0,
            "overlap_hours_multinames": 0.0,
            "number_encounters": 1.0,
        },
    },
    {
        "id": "os-vessel-4",
        "name": "OCEANIC LONGLINER",
        "category": "fishing",
        "flag": "UNKNOWN",
        "latitude": 14.15,
        "longitude": 61.80,
        "speedKnots": 6.2,
        "courseDeg": 152.0,
        "headingDeg": None,
        "ageMinutes": 215,
        "gapAfterIdx": 6,
        "features": {
            "mmsi": "600924599",
            "vessel_class": "drifting_longlines",
            "is_fishing": True,
            "best_flag": "UNKNOWN",
            "top_port_state": "UNKNOWN",
            "hours": 4581.0,
            "positions": 11845.0,
            "active_hours": 4498.0,
            "active_positions": 11660.0,
            "average_voyage_duration_hours": 4581.0,
            "number_voyages": 1.0,
            "gaps_count": 105.0,
            "disabling_over_12_hours": 20.0,
            "disabling_over_24_hours": 13.0,
            "overlap_hours_multinames": 271.0,
            "number_encounters": 0.0,
        },
    },
    {
        "id": "os-vessel-5",
        "name": "ARABIAN PEARL",
        "category": "tanker",
        "flag": "SA",
        "latitude": 23.80,
        "longitude": 59.40,
        "speedKnots": 13.1,
        "courseDeg": 135.0,
        "headingDeg": 136.0,
        "ageMinutes": 145,
        "features": {
            "mmsi": "403511290",
            "vessel_class": "tanker",
            "is_fishing": False,
            "ais_shipname": "ARABIAN PEARL",
            "registry_shipname": "ARABIAN PEARL",
            "ais_imo": "9510044",
            "registry_imo": "9510044",
            "best_flag": "SAU",
            "ais_flag": "SAU",
            "registry_flag": "SAU",
            "top_port": "FUJAIRAH",
            "top_port_state": "ARE",
            "hours": 240.0,
            "positions": 810.0,
            "active_hours": 225.0,
            "active_positions": 790.0,
            "average_voyage_duration_hours": 60.0,
            "number_voyages": 4.0,
            "gaps_count": 3.0,
            "disabling_over_12_hours": 0.0,
            "disabling_over_24_hours": 0.0,
            "overlap_hours_multinames": 0.0,
            "number_encounters": 0.0,
        },
    },
    {
        "id": "os-vessel-6",
        "name": "UNKNOWN CONTACT 07",
        "category": "unknown",
        "flag": None,
        "latitude": 5.45,
        "longitude": 96.75,
        "speedKnots": None,
        "courseDeg": None,
        "headingDeg": None,
        "ageMinutes": 85,
        "features": {
            "mmsi": "130000053",
            "vessel_class": "trawlers",
            "is_fishing": True,
            "ais_shipname": "RECON135",
            "best_flag": "UNKNOWN",
            "top_port_state": "UNKNOWN",
            "hours": 4.5,
            "positions": 14.0,
            "active_hours": 4.5,
            "active_positions": 14.0,
            "average_voyage_duration_hours": 4.5,
            "number_voyages": 1.0,
            "gaps_count": 0.0,
            "disabling_over_12_hours": 0.0,
            "disabling_over_24_hours": 0.0,
            "overlap_hours_multinames": 0.0,
            "number_encounters": 0.0,
        },
    },
    {
        "id": "os-vessel-7",
        "name": "STRAITS SENTINEL",
        "category": "other",
        "flag": "SG",
        "latitude": 2.15,
        "longitude": 102.25,
        "speedKnots": 10.2,
        "courseDeg": 308.0,
        "headingDeg": 309.0,
        "ageMinutes": 11,
        "features": {
            "mmsi": "563882100",
            "vessel_class": "supply_vessel",
            "is_fishing": False,
            "ais_shipname": "STRAITS SENTINEL",
            "registry_shipname": "STRAITS SENTINEL",
            "ais_imo": "9642010",
            "registry_imo": "9642010",
            "ais_callsign": "9VSS8",
            "registry_callsign": "9VSS8",
            "best_flag": "SGP",
            "ais_flag": "SGP",
            "registry_flag": "SGP",
            "top_port": "SINGAPORE",
            "top_port_state": "SGP",
            "hours": 540.0,
            "positions": 2100.0,
            "active_hours": 505.0,
            "active_positions": 1980.0,
            "average_voyage_duration_hours": 54.0,
            "number_voyages": 10.0,
            "gaps_count": 1.0,
            "disabling_over_12_hours": 0.0,
            "disabling_over_24_hours": 0.0,
            "overlap_hours_multinames": 0.0,
            "number_encounters": 0.0,
        },
    },
    {
        "id": "os-vessel-8",
        "name": "MONSOON DRIFTER",
        "category": "fishing",
        "flag": "LK",
        "latitude": 8.95,
        "longitude": 85.40,
        "speedKnots": 5.3,
        "courseDeg": 70.0,
        "headingDeg": 72.0,
        "ageMinutes": 190,
        "gapAfterIdx": 7,
        "features": {
            "mmsi": "417902331",
            "vessel_class": "set_gillnets",
            "is_fishing": True,
            "ais_shipname": "MONSOON DRIFTER",
            "registry_shipname": "MONSOON DRIFTER",
            "best_flag": "LKA",
            "ais_flag": "LKA",
            "registry_flag": "LKA",
            "top_port": "TRINCOMALEE",
            "top_port_state": "LKA",
            "hours": 380.0,
            "positions": 490.0,
            "active_hours": 185.0,
            "active_positions": 260.0,
            "average_voyage_duration_hours": 95.0,
            "number_voyages": 4.0,
            "gaps_count": 21.0,
            "disabling_over_12_hours": 1.0,
            "disabling_over_24_hours": 0.0,
            "overlap_hours_multinames": 4.0,
            "number_encounters": 2.0,
        },
    },
]


def _build_track(
    lat: float,
    lon: float,
    observed_dt: datetime,
    speed_knots: float | None,
    course_deg: float | None,
    gap_after_idx: int | None = None,
) -> list[TrackPointSchema]:
    speed = speed_knots if speed_knots is not None else 5.0
    course = course_deg if course_deg is not None else 90.0
    bearing_rad = math.radians(course)
    points: list[TrackPointSchema] = []
    for h in range(10, -1, -1):
        dist_nm = speed * h
        d_lat = (dist_nm * math.cos(bearing_rad)) / 60.0
        cos_lat = max(math.cos(math.radians(lat)), 0.2)
        d_lon = (dist_nm * math.sin(bearing_rad)) / (60.0 * cos_lat)
        idx = 10 - h
        pt_time = observed_dt - timedelta(hours=h)
        points.append(
            TrackPointSchema(
                latitude=round(lat - d_lat, 5),
                longitude=round(lon - d_lon, 5),
                observedAt=pt_time.isoformat().replace("+00:00", "Z"),
                speedKnots=speed_knots,
                courseDeg=course_deg,
                gapBefore=True if (gap_after_idx is not None and idx == gap_after_idx) else None,
            )
        )
    return points


def build_review_for_prediction(
    vessel: VesselObservationSchema,
    pred: ScoredVesselResult,
    feature_payload: dict[str, Any],
) -> ReviewItemSchema | None:
    """Create an analyst review item when the ML model flags risk, anomaly, or insufficient data."""
    should_flag = (
        pred.supervised_disabling_flagged
        or pred.unsupervised_anomaly_flag
        or pred.observation_status != "Consistent Observation"
        or pred.disabling_risk_prob >= 0.35
    )
    if not should_flag:
        return None

    gaps = float(feature_payload.get("gaps_count", 0) or 0)
    if pred.observation_status == "Insufficient Data":
        kind = "inconsistent_observation"
        summary = (
            f"Insufficient behavioral history ({feature_payload.get('hours', 0)}h / "
            f"{feature_payload.get('positions', 0)} positions) — ML status: {pred.observation_status} "
            f"(confidence: {pred.confidence})."
        )
    elif gaps >= 5 or pred.supervised_disabling_flagged:
        kind = "reporting_gap"
        summary = (
            f"Behavioral ML review ({pred.observation_status}): supervised AIS-disabling risk "
            f"{pred.disabling_risk_prob:.1%} (threshold {pred.decision_threshold:.1%}), "
            f"unsupervised anomaly score {pred.unsupervised_anomaly_score:.3f} "
            f"({'outlier' if pred.unsupervised_anomaly_flag else 'nominal'}), "
            f"confidence: {pred.confidence}."
        )
    else:
        kind = "inconsistent_observation"
        summary = (
            f"Behavioral anomaly review ({pred.observation_status}): unsupervised IsolationForest "
            f"score {pred.unsupervised_anomaly_score:.3f}, supervised disabling risk "
            f"{pred.disabling_risk_prob:.1%}, confidence: {pred.confidence}."
        )

    return ReviewItemSchema(
        id=f"rev-{vessel.id}",
        vesselId=vessel.id,
        kind=kind,
        summary=summary,
        confidence=pred.disabling_risk_prob,
        observedAt=vessel.observedAt,
        source=vessel.source,
        evidenceRefs=[
            f"ml:disabling_risk_prob={pred.disabling_risk_prob:.4f}",
            f"ml:unsupervised_anomaly_score={pred.unsupervised_anomaly_score:.4f}",
            f"ml:status={pred.observation_status}",
            f"obs:{vessel.id}@{vessel.observedAt}",
        ],
        status="new",
        synthetic=vessel.synthetic,
        notes="",
        alternativeExplanations=[
            "Terrestrial or satellite AIS receiver coverage gap in this corridor",
            "Transponder power cycle, equipment fault, or antenna obstruction",
            "Registry/AIS formatting discrepancy rather than intentional spoofing",
            "Behavioral AIS model output only — not direct evidence of illegal activity or SAR detection",
        ],
    )


def seed_initial_data(
    repo: MaritimeRepository,
    ml_service: OceanSentinelMLService,
    now: datetime | None = None,
) -> int:
    """Populate SQLite with synthetic seed observations scored by the real ML pipeline."""
    if repo.count_vessels() > 0:
        return 0

    ref_now = now or datetime.now(timezone.utc)
    feature_inputs: list[VesselFeatureInput] = []
    for prof in _SEED_PROFILES:
        feat = dict(prof["features"])
        feat["vessel_id"] = prof["id"]
        feature_inputs.append(VesselFeatureInput(**feat))

    predictions = ml_service.score(feature_inputs)
    scored_at = ref_now.isoformat().replace("+00:00", "Z")

    for prof, feat_input, pred in zip(_SEED_PROFILES, feature_inputs, predictions):
        obs_dt = ref_now - timedelta(minutes=int(prof["ageMinutes"]))
        obs_iso = obs_dt.isoformat().replace("+00:00", "Z")
        rec_iso = (obs_dt + timedelta(seconds=12)).isoformat().replace("+00:00", "Z")

        category: VesselCategory = prof["category"]
        vessel = VesselObservationSchema(
            id=prof["id"],
            name=prof["name"],
            mmsi=str(prof["features"].get("mmsi")) if prof["features"].get("mmsi") else None,
            imo=str(prof["features"].get("ais_imo")) if prof["features"].get("ais_imo") else None,
            category=category,
            flag=prof.get("flag"),
            latitude=float(prof["latitude"]),
            longitude=float(prof["longitude"]),
            speedKnots=prof.get("speedKnots"),
            courseDeg=prof.get("courseDeg"),
            headingDeg=prof.get("headingDeg"),
            observedAt=obs_iso,
            receivedAt=rec_iso,
            source=SEED_SOURCE,
            synthetic=True,
        )
        feat_dict = feat_input.model_dump()
        repo.upsert_vessel_observation(vessel, feature_payload=feat_dict)
        track_pts = _build_track(
            lat=vessel.latitude,
            lon=vessel.longitude,
            observed_dt=obs_dt,
            speed_knots=vessel.speedKnots,
            course_deg=vessel.courseDeg,
            gap_after_idx=prof.get("gapAfterIdx"),
        )
        repo.replace_track_points(vessel.id, track_pts)
        repo.save_prediction(
            vessel_id=vessel.id,
            mmsi=vessel.mmsi,
            feature_payload=feat_dict,
            prediction=pred,
            scored_at=scored_at,
        )
        review = build_review_for_prediction(vessel, pred, feat_dict)
        if review is not None:
            repo.upsert_review(review)

    return len(_SEED_PROFILES)
