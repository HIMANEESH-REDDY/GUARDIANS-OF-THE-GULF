"""Sensitivity of SAR-AIS correlation to distance and time tolerances.

The backend correlation function is SQLite-bound, so this benchmark reuses its
real primitives and exact gate/score formulas rather than a different matcher:

    distance_km = haversine_km(candidate, AIS)
    time_minutes = abs(acquisition_time - AIS_time) / 60
    match when distance <= distance_tolerance and time <= time_tolerance
    score = distance / max(distance_tolerance, 0.1)
            + time / max(time_tolerance, 1.0)
    confidence = clamp(1 - 0.5*(distance/distance_tolerance)
                           - 0.5*(time/time_tolerance), 0, 1)

Source: src/backend/correlation_service.py::run_backend_correlation.

Run from the app root:
    .venv313\\Scripts\\python.exe scripts\\correlation_sensitivity.py
"""

from __future__ import annotations

import argparse
import inspect
import json
import math
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from src.backend.correlation_service import run_backend_correlation  # noqa: E402
from src.backend.sar_module.matching import _time_delta, haversine_km  # noqa: E402

BASE_TIME = datetime(2026, 12, 12, 10, 0, tzinfo=timezone.utc)
DISTANCE_TOLERANCES_KM = (5.0, 10.0, 15.0, 25.0)
TIME_TOLERANCES_MINUTES = (30.0, 60.0, 120.0)
TRUE_DISTANCE_OFFSETS_KM = (1.5, 4.0, 7.0, 11.0, 14.0, 20.0, 30.0)
TRUE_TIME_OFFSETS_MINUTES = (0, 15, 45, 90, 110, 180)
NEGATIVE_DISTANCE_OFFSETS_KM = (2.0, 4.8, 9.0, 13.0, 19.0, 26.0)
NEGATIVE_TIME_OFFSETS_MINUTES = (25, 60, 90)
SEED = 20261212


def documented_defaults() -> dict[str, float]:
    """Read the real function defaults so documentation cannot drift silently."""
    signature = inspect.signature(run_backend_correlation)
    return {
        "distance_tolerance_km": float(signature.parameters["distance_tolerance_km"].default),
        "time_tolerance_minutes": float(signature.parameters["time_tolerance_minutes"].default),
    }


def _iso(moment: datetime) -> str:
    return moment.isoformat().replace("+00:00", "Z")


def _offset_position(
    latitude: float, longitude: float, distance_km: float, bearing_deg: float
) -> tuple[float, float]:
    """Small equirectangular offset; distances stay accurate at these scales."""
    radians = math.radians(bearing_deg)
    delta_lat = distance_km * math.cos(radians) / 111.32
    delta_lon = distance_km * math.sin(radians) / (
        111.32 * max(math.cos(math.radians(latitude)), 1e-6)
    )
    return latitude + delta_lat, longitude + delta_lon


def _cell(index: int, columns: int, south: float, west: float, spacing_deg: float) -> tuple[float, float]:
    row, column = divmod(index, columns)
    return south + row * spacing_deg, west + column * spacing_deg


def build_scenario(seed: int = SEED) -> dict[str, Any]:
    """Build synthetic AIS observations plus true pairs and negative controls.

    Every positive cell holds exactly one AIS observation, so a match there can
    only be the intended vessel. Negative cells hold a decoy AIS observation and
    a SAR candidate that ground truth declares is *not* that vessel (clutter or a
    different contact). Any match on a negative is therefore a false match.
    """
    del seed  # Layout is fixed; the argument documents that no random data is used.

    ais_records: list[dict[str, Any]] = []
    true_candidates: list[dict[str, Any]] = []
    negative_candidates: list[dict[str, Any]] = []
    true_id = 0

    for replicate, sign in enumerate((1.0, -1.0)):
        for distance_offset in TRUE_DISTANCE_OFFSETS_KM:
            for time_offset in TRUE_TIME_OFFSETS_MINUTES:
                latitude, longitude = _cell(
                    true_id, columns=8, south=9.0, west=60.0, spacing_deg=0.9
                )
                bearing = 15.0 + (true_id * 37.0) % 330.0
                candidate_lat, candidate_lon = _offset_position(
                    latitude, longitude, distance_offset, bearing
                )
                observed = BASE_TIME + timedelta(minutes=sign * time_offset)
                ais_id = f"ais-true-{true_id:03d}"
                ais_records.append(
                    {
                        "record_id": ais_id,
                        "vessel_id": ais_id,
                        "mmsi": f"200{true_id:06d}",
                        "vessel_name": f"TRUE {true_id:03d}",
                        "latitude": round(latitude, 7),
                        "longitude": round(longitude, 7),
                        "observed_at": _iso(BASE_TIME),
                        "speed_knots": 10.0,
                        "course_deg": 90.0,
                    }
                )
                true_candidates.append(
                    {
                        "id": f"sar-true-{true_id:03d}",
                        "intended_ais_id": ais_id,
                        "latitude": round(candidate_lat, 7),
                        "longitude": round(candidate_lon, 7),
                        "observed_at": _iso(observed),
                        "distance_offset_km": distance_offset,
                        "time_offset_minutes": time_offset,
                        "replicate": replicate,
                    }
                )
                true_id += 1

    negative_id = 0
    for distance_offset in NEGATIVE_DISTANCE_OFFSETS_KM:
        for time_offset in NEGATIVE_TIME_OFFSETS_MINUTES:
            latitude, longitude = _cell(
                negative_id, columns=6, south=30.0, west=60.0, spacing_deg=0.9
            )
            bearing = 20.0 + (negative_id * 53.0) % 320.0
            candidate_lat, candidate_lon = _offset_position(
                latitude, longitude, distance_offset, bearing
            )
            ais_id = f"ais-decoy-{negative_id:03d}"
            ais_records.append(
                {
                    "record_id": ais_id,
                    "vessel_id": ais_id,
                    "mmsi": f"300{negative_id:06d}",
                    "vessel_name": f"DECOY {negative_id:03d}",
                    "latitude": round(latitude, 7),
                    "longitude": round(longitude, 7),
                    "observed_at": _iso(BASE_TIME),
                    "speed_knots": 8.0,
                    "course_deg": 270.0,
                }
            )
            negative_candidates.append(
                {
                    "id": f"sar-negative-{negative_id:03d}",
                    "intended_ais_id": None,
                    "latitude": round(candidate_lat, 7),
                    "longitude": round(candidate_lon, 7),
                    "observed_at": _iso(BASE_TIME + timedelta(minutes=time_offset)),
                    "distance_offset_km": distance_offset,
                    "time_offset_minutes": time_offset,
                }
            )
            negative_id += 1

    return {
        "ais_records": ais_records,
        "true_candidates": true_candidates,
        "negative_candidates": negative_candidates,
    }


def match_candidate(
    candidate: dict[str, Any],
    ais_records: list[dict[str, Any]],
    distance_tolerance_km: float,
    time_tolerance_minutes: float,
) -> dict[str, Any] | None:
    """Faithful copy of the backend gate and score selection for one candidate."""
    if candidate.get("latitude") is None or candidate.get("longitude") is None:
        return None
    acq_ts = candidate.get("observed_at")
    candidates: list[tuple[float, float, float, dict[str, Any]]] = []
    for record in ais_records:
        distance_km = haversine_km(
            float(candidate["latitude"]),
            float(candidate["longitude"]),
            float(record["latitude"]),
            float(record["longitude"]),
        )
        time_minutes = _time_delta(acq_ts, record["observed_at"])
        if time_minutes is None:
            continue
        if distance_km <= distance_tolerance_km and time_minutes <= time_tolerance_minutes:
            score = distance_km / max(distance_tolerance_km, 0.1) + time_minutes / max(
                time_tolerance_minutes, 1.0
            )
            candidates.append((score, distance_km, time_minutes, record))
    if not candidates:
        return None
    _, best_distance, best_time, best_record = min(candidates, key=lambda item: item[0])
    confidence = round(
        max(
            0.0,
            min(
                1.0,
                1.0
                - 0.5 * (best_distance / max(distance_tolerance_km, 0.1))
                - 0.5 * (best_time / max(time_tolerance_minutes, 1.0)),
            ),
        ),
        4,
    )
    return {
        "ais_record_id": best_record["record_id"],
        "distance_km": round(best_distance, 6),
        "time_delta_minutes": round(best_time, 6),
        "confidence": confidence,
    }


def evaluate(
    scenario: dict[str, Any],
    distance_tolerance_km: float,
    time_tolerance_minutes: float,
) -> dict[str, Any]:
    """Evaluate every true pair and negative control at one tolerance pair."""
    true_matches = 0
    correct_vessel_matches = 0
    for candidate in scenario["true_candidates"]:
        match = match_candidate(
            candidate,
            scenario["ais_records"],
            distance_tolerance_km,
            time_tolerance_minutes,
        )
        if match is not None:
            true_matches += 1
            if match["ais_record_id"] == candidate["intended_ais_id"]:
                correct_vessel_matches += 1

    false_matches = 0
    for candidate in scenario["negative_candidates"]:
        if (
            match_candidate(
                candidate,
                scenario["ais_records"],
                distance_tolerance_km,
                time_tolerance_minutes,
            )
            is not None
        ):
            false_matches += 1

    true_total = len(scenario["true_candidates"])
    negative_total = len(scenario["negative_candidates"])
    return {
        "distance_tolerance_km": distance_tolerance_km,
        "time_tolerance_minutes": time_tolerance_minutes,
        "true_candidates": true_total,
        "true_matches": true_matches,
        "match_rate": round(true_matches / true_total, 6) if true_total else 0.0,
        "correct_vessel_matches": correct_vessel_matches,
        "correct_vessel_rate": round(correct_vessel_matches / true_total, 6)
        if true_total
        else 0.0,
        "negative_candidates": negative_total,
        "false_matches": false_matches,
        "false_match_rate": round(false_matches / negative_total, 6)
        if negative_total
        else 0.0,
    }


def run_evaluation(
    distance_tolerances_km: tuple[float, ...] = DISTANCE_TOLERANCES_KM,
    time_tolerances_minutes: tuple[float, ...] = TIME_TOLERANCES_MINUTES,
    seed: int = SEED,
    output_path: Path | None = None,
) -> dict[str, Any]:
    """Run the full tolerance grid and optionally write deterministic JSON."""
    scenario = build_scenario(seed=seed)
    defaults = documented_defaults()
    results = [
        evaluate(scenario, distance, time)
        for distance in distance_tolerances_km
        for time in time_tolerances_minutes
    ]
    default_result = evaluate(
        scenario, defaults["distance_tolerance_km"], defaults["time_tolerance_minutes"]
    )

    result: dict[str, Any] = {
        "method": (
            "Faithful reimplementation of the gate and score selection in "
            "src/backend/correlation_service.py::run_backend_correlation, using the real "
            "haversine_km and _time_delta primitives. The backend function is SQLite-bound, "
            "so it was not invoked directly."
        ),
        "source_function": "src/backend/correlation_service.py::run_backend_correlation",
        "documented_defaults": defaults,
        "seed": seed,
        "scenario": {
            "true_pairs": len(scenario["true_candidates"]),
            "negative_controls": len(scenario["negative_candidates"]),
            "ais_records": len(scenario["ais_records"]),
            "true_distance_offsets_km": list(TRUE_DISTANCE_OFFSETS_KM),
            "true_time_offsets_minutes": list(TRUE_TIME_OFFSETS_MINUTES),
            "negative_distance_offsets_km": list(NEGATIVE_DISTANCE_OFFSETS_KM),
            "negative_time_offsets_minutes": list(NEGATIVE_TIME_OFFSETS_MINUTES),
            "distance_tolerances_km": list(distance_tolerances_km),
            "time_tolerances_minutes": list(time_tolerances_minutes),
            "ais_representation": (
                "One timestamped AIS observation per synthetic vessel track cell, which is the "
                "record shape consumed by the backend correlation loop."
            ),
            "design": (
                "Isolated positive cells (one intended AIS observation each) and isolated "
                "negative cells (a decoy AIS observation plus a SAR candidate declared not to "
                "be that vessel). True match rate measures the gate; false match rate measures "
                "how often clutter/other contacts inside the gate are labelled consistent."
            ),
        },
        "default_result": default_result,
        "results": results,
        "caveat": (
            "Synthetic only. The absolute rates depend on the deliberately broad offset grid, "
            "which places true and negative pairs both inside and outside each tolerance. These "
            "numbers do not estimate field SAR-AIS agreement; they show how the gate behaves as "
            "its distance and time tolerances change. A real evaluation needs contemporaneous, "
            "georeferenced SAR chips and complete AIS tracks with known identity."
        ),
    }
    if output_path is not None:
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(dump_json(result), encoding="utf-8")
    return result


def dump_json(result: dict[str, Any]) -> str:
    """Stable serialization: sorted keys, fixed indentation, trailing newline."""
    return json.dumps(result, indent=2, sort_keys=True) + "\n"


def _print_table(result: dict[str, Any]) -> None:
    defaults = result["documented_defaults"]
    print(f"{'distance km':>11} | {'time min':>8} | {'match rate':>10} | {'false match':>11}")
    print("-" * 49)
    for item in result["results"]:
        marker = (
            "*"
            if abs(item["distance_tolerance_km"] - defaults["distance_tolerance_km"]) < 1e-9
            and abs(item["time_tolerance_minutes"] - defaults["time_tolerance_minutes"]) < 1e-9
            else " "
        )
        print(
            f"{item['distance_tolerance_km']:>11.1f}{marker}| "
            f"{item['time_tolerance_minutes']:>8.0f} | {item['match_rate']:>10.3f} | "
            f"{item['false_match_rate']:>11.3f}"
        )
    default = result["default_result"]
    print(
        f"\n* documented default: {defaults['distance_tolerance_km']:.1f} km / "
        f"+/-{defaults['time_tolerance_minutes']:.0f} min -> match rate "
        f"{default['match_rate']:.3f}, false-match rate {default['false_match_rate']:.3f}"
    )
    print(f"Synthetic-only caveat: {result['caveat']}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=SEED)
    parser.add_argument(
        "--distances",
        type=float,
        nargs="+",
        default=list(DISTANCE_TOLERANCES_KM),
        help="Distance tolerances in km.",
    )
    parser.add_argument(
        "--times",
        type=float,
        nargs="+",
        default=list(TIME_TOLERANCES_MINUTES),
        help="Time tolerances in minutes.",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=PROJECT_ROOT / "models" / "correlation_sensitivity.json",
    )
    args = parser.parse_args(argv)

    result = run_evaluation(
        distance_tolerances_km=tuple(args.distances),
        time_tolerances_minutes=tuple(args.times),
        seed=args.seed,
        output_path=args.output,
    )
    _print_table(result)
    print(f"\nWrote {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
