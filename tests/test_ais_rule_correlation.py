from __future__ import annotations

from src.backend.correlation_service import _ais_rule_flag_maps


def test_correlation_uses_deterministic_ais_rule_flags_not_archived_ml_scores() -> None:
    records = [
        {
            "vessel_id": "gap-vessel",
            "mmsi": "123456789",
            "vessel_name": "GAP TRADER",
            "latitude": 12.0,
            "longitude": 53.0,
            "observed_at": "2026-12-12T00:00:00Z",
            "speed_knots": 0.0,
            "course_deg": 0.0,
        },
        {
            "vessel_id": "gap-vessel",
            "mmsi": "123456789",
            "vessel_name": "GAP TRADER",
            "latitude": 12.0,
            "longitude": 53.0,
            "observed_at": "2026-12-12T06:00:00Z",
            "speed_knots": 0.0,
            "course_deg": 0.0,
        },
        {
            "vessel_id": "steady-vessel",
            "mmsi": "987654321",
            "vessel_name": "STEADY TRADER",
            "latitude": 12.0,
            "longitude": 53.0,
            "observed_at": "2026-12-12T00:00:00Z",
            "speed_knots": 0.0,
            "course_deg": 0.0,
        },
        {
            "vessel_id": "steady-vessel",
            "mmsi": "987654321",
            "vessel_name": "STEADY TRADER",
            "latitude": 12.0,
            "longitude": 53.0,
            "observed_at": "2026-12-12T00:30:00Z",
            "speed_knots": 0.0,
            "course_deg": 0.0,
        },
    ]

    by_mmsi, by_vessel = _ais_rule_flag_maps(records)

    assert by_mmsi["123456789"] is True
    assert by_vessel["gap-vessel"] is True
    assert by_mmsi["987654321"] is False
    assert by_vessel["steady-vessel"] is False
