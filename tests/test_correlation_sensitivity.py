"""Checks for the SAR-AIS correlation tolerance sensitivity benchmark."""

from __future__ import annotations

import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT / "scripts"))

import correlation_sensitivity  # noqa: E402


def test_documented_default_tolerance_is_the_real_backend_default() -> None:
    defaults = correlation_sensitivity.documented_defaults()
    assert defaults["distance_tolerance_km"] == 15.0
    assert defaults["time_tolerance_minutes"] == 120.0

    result = correlation_sensitivity.run_evaluation()
    assert result["documented_defaults"] == defaults
    assert result["default_result"]["distance_tolerance_km"] == 15.0
    assert result["default_result"]["time_tolerance_minutes"] == 120.0


def test_tighter_tolerances_reduce_matches_on_the_fixed_scenario() -> None:
    scenario = correlation_sensitivity.build_scenario()
    loose = correlation_sensitivity.evaluate(scenario, 15.0, 120.0)
    tight = correlation_sensitivity.evaluate(scenario, 5.0, 30.0)

    assert tight["true_matches"] < loose["true_matches"]
    assert tight["match_rate"] < loose["match_rate"]
    assert tight["false_matches"] < loose["false_matches"]
    assert tight["false_match_rate"] < loose["false_match_rate"]


def test_match_rate_is_monotonic_when_one_tolerance_widens() -> None:
    scenario = correlation_sensitivity.build_scenario()
    at_default_time = [
        correlation_sensitivity.evaluate(scenario, distance, 120.0)["true_matches"]
        for distance in (5.0, 10.0, 15.0, 25.0)
    ]
    assert at_default_time == sorted(at_default_time)

    at_default_distance = [
        correlation_sensitivity.evaluate(scenario, 15.0, minutes)["true_matches"]
        for minutes in (30.0, 60.0, 120.0)
    ]
    assert at_default_distance == sorted(at_default_distance)
