"""Synthetic vessel fixtures for deterministic AIS and maritime UI acceptance tests."""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any

from src.backend.repository import MaritimeRepository
from src.backend.schemas import (
    ReviewItemSchema,
    TrackPointSchema,
    VesselCategory,
    VesselObservationSchema,
)

SEED_SOURCE = "STARFORGE Synthetic AIS Demonstration Fixtures"

# Curated synthetic maritime profiles in the Gulf / Indian Ocean shipping corridors.
# All records are explicitly synthetic and never treated as real maritime observations.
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


def seed_initial_data(
    repo: MaritimeRepository,
    now: datetime | None = None,
) -> int:
    """Populate the database with clearly labelled synthetic tracks and deterministic review fixtures."""
    if repo.count_vessels() > 0:
        return 0

    ref_now = now or datetime.now(timezone.utc)
    for prof in _SEED_PROFILES:
        features = dict(prof["features"])
        obs_dt = ref_now - timedelta(minutes=int(prof["ageMinutes"]))
        obs_iso = obs_dt.isoformat().replace("+00:00", "Z")
        rec_iso = (obs_dt + timedelta(seconds=12)).isoformat().replace("+00:00", "Z")

        vessel = VesselObservationSchema(
            id=prof["id"],
            name=prof["name"],
            mmsi=str(features.get("mmsi")) if features.get("mmsi") else None,
            imo=str(features.get("ais_imo")) if features.get("ais_imo") else None,
            category=prof["category"],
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
        repo.upsert_vessel_observation(vessel)
        track_pts = _build_track(
            lat=vessel.latitude,
            lon=vessel.longitude,
            observed_dt=obs_dt,
            speed_knots=vessel.speedKnots,
            course_deg=vessel.courseDeg,
            gap_after_idx=prof.get("gapAfterIdx"),
        )
        repo.replace_track_points(vessel.id, track_pts)

        # These review items are synthetic UI fixtures, never real-world alerts.
        if prof.get("gapAfterIdx") is not None or float(features.get("gaps_count", 0) or 0) >= 5:
            review = ReviewItemSchema(
                id=f"rev-ais-{vessel.id}",
                vesselId=vessel.id,
                kind="reporting_gap",
                summary=(
                    "Synthetic demonstration track contains an inserted AIS observation gap. "
                    "This fixture is not a real vessel event or evidence of intentional disabling."
                ),
                confidence=None,
                observedAt=obs_iso,
                source=SEED_SOURCE,
                evidenceRefs=[
                    f"synthetic-track:{vessel.id}",
                    f"obs:{vessel.id}@{obs_iso}",
                ],
                status="new",
                synthetic=True,
                notes="Synthetic fixture for interface testing only.",
                alternativeExplanations=[
                    "Receiver coverage or data ingestion gap",
                    "Transponder power cycle, equipment fault, or antenna obstruction",
                    "Legitimate anchoring, fishing, waiting, or manoeuvring activity",
                ],
            )
            repo.upsert_review(review)

    return len(_SEED_PROFILES)
