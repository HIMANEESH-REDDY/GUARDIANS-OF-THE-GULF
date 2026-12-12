"""Feature engineering and data preparation for OceanSentinel AI."""

from __future__ import annotations

import numpy as np
import pandas as pd

TARGET_COLUMN = "ais_disabling_anomaly"

LEAKAGE_COLUMNS = [
    "disabling_over_12_hours",
    "disabling_over_24_hours",
]

DROP_ALL_NULL_COLUMNS = [
    "dist_to_forced_labor",
    "dist_to_iuu",
]

NUMERIC_FEATURES = [
    "is_fishing_num",
    "hours",
    "positions",
    "active_hours",
    "active_positions",
    "active_hours_ratio",
    "active_positions_ratio",
    "positions_per_hour",
    "active_positions_per_hour",
    "average_voyage_duration_hours",
    "number_voyages",
    "total_voyage_hours",
    "gaps_count",
    "gaps_per_100_hours",
    "overlap_hours_multinames",
    "overlap_ratio",
    "number_encounters",
    "number_forced_labor_encounters",
    "number_iuu_listed_encounters",
    "number_previously_iuu_listed_encounters",
    "previously_iuu_listed",
    "has_ais_shipname",
    "has_registry_shipname",
    "has_ais_imo",
    "has_registry_imo",
    "has_ais_callsign",
    "has_registry_callsign",
    "has_top_port",
    "identity_completeness",
    "shipname_mismatch",
    "imo_mismatch",
    "flag_mismatch",
    "callsign_mismatch",
]

CATEGORICAL_FEATURES = [
    "vessel_class",
    "best_flag",
    "top_port_state",
]

UNSUPERVISED_EXTRA_FEATURES = [
    "disabling_over_12_hours",
    "disabling_over_24_hours",
]


def _norm_str(series: pd.Series) -> pd.Series:
    return (
        series.fillna("")
        .astype(str)
        .str.strip()
        .str.upper()
        .str.replace(r"[^A-Z0-9]", "", regex=True)
    )


def _pair_mismatch(df: pd.DataFrame, col_a: str, col_b: str) -> pd.Series:
    a = _norm_str(df[col_a]) if col_a in df.columns else pd.Series("", index=df.index)
    b = _norm_str(df[col_b]) if col_b in df.columns else pd.Series("", index=df.index)
    both_present = (a != "") & (b != "")
    return (both_present & (a != b)).astype(np.int8)


def engineer_features(df: pd.DataFrame) -> pd.DataFrame:
    """Create behavioral, registry-consistency, and ratio features from raw IUU CSV data."""
    out = pd.DataFrame(index=df.index)

    is_fish = df.get("is_fishing", pd.Series(False, index=df.index))
    if is_fish.dtype == object:
        out["is_fishing_num"] = is_fish.astype(str).str.lower().eq("true").astype(np.int8)
    else:
        out["is_fishing_num"] = is_fish.fillna(False).astype(np.int8)

    base_numeric = [
        "hours",
        "positions",
        "active_hours",
        "active_positions",
        "average_voyage_duration_hours",
        "number_voyages",
        "gaps_count",
        "overlap_hours_multinames",
        "number_encounters",
        "number_forced_labor_encounters",
        "number_iuu_listed_encounters",
        "number_previously_iuu_listed_encounters",
        "previously_iuu_listed",
    ]
    for col in base_numeric:
        out[col] = pd.to_numeric(df.get(col, 0), errors="coerce").fillna(0.0)

    eps = 1e-6
    out["active_hours_ratio"] = np.clip(out["active_hours"] / (out["hours"] + eps), 0.0, 1.0)
    out["active_positions_ratio"] = np.clip(
        out["active_positions"] / (out["positions"] + eps), 0.0, 1.0
    )
    out["positions_per_hour"] = np.clip(out["positions"] / (out["hours"] + eps), 0.0, 500.0)
    out["active_positions_per_hour"] = np.clip(
        out["active_positions"] / (out["active_hours"] + eps), 0.0, 500.0
    )
    out["total_voyage_hours"] = out["average_voyage_duration_hours"] * out["number_voyages"]
    out["gaps_per_100_hours"] = np.clip(
        out["gaps_count"] / (out["hours"] + eps) * 100.0, 0.0, 1000.0
    )
    out["overlap_ratio"] = np.clip(
        out["overlap_hours_multinames"] / (out["hours"] + eps), 0.0, 1.0
    )

    presence_cols = {
        "has_ais_shipname": "ais_shipname",
        "has_registry_shipname": "registry_shipname",
        "has_ais_imo": "ais_imo",
        "has_registry_imo": "registry_imo",
        "has_ais_callsign": "ais_callsign",
        "has_registry_callsign": "registry_callsign",
        "has_top_port": "top_port",
    }
    for feat_name, raw_col in presence_cols.items():
        if raw_col in df.columns:
            out[feat_name] = (
                df[raw_col].notna() & df[raw_col].astype(str).str.strip().ne("")
            ).astype(np.int8)
        else:
            out[feat_name] = np.int8(0)

    out["identity_completeness"] = (
        out["has_ais_shipname"]
        + out["has_registry_shipname"]
        + out["has_ais_imo"]
        + out["has_registry_imo"]
        + out["has_ais_callsign"]
        + out["has_registry_callsign"]
    )

    out["shipname_mismatch"] = _pair_mismatch(df, "ais_shipname", "registry_shipname")
    out["imo_mismatch"] = _pair_mismatch(df, "ais_imo", "registry_imo")
    out["flag_mismatch"] = _pair_mismatch(df, "ais_flag", "registry_flag")
    out["callsign_mismatch"] = _pair_mismatch(df, "ais_callsign", "registry_callsign")

    for cat_col in CATEGORICAL_FEATURES:
        if cat_col in df.columns:
            out[cat_col] = (
                df[cat_col].fillna("UNKNOWN").astype(str).str.strip().replace("", "UNKNOWN")
            )
        else:
            out[cat_col] = "UNKNOWN"

    return out


def build_supervised_target(df: pd.DataFrame) -> pd.Series:
    """Binary target: 1 if vessel had AIS disabling event (>12h), else 0."""
    dis12 = pd.to_numeric(df["disabling_over_12_hours"], errors="coerce").fillna(0)
    return (dis12 > 0).astype(np.int8).rename(TARGET_COLUMN)


def build_unsupervised_matrix(df: pd.DataFrame, engineered: pd.DataFrame) -> pd.DataFrame:
    """Numeric feature matrix for unsupervised anomaly detection."""
    unsup = engineered[NUMERIC_FEATURES].copy()
    for col in UNSUPERVISED_EXTRA_FEATURES:
        unsup[col] = pd.to_numeric(df.get(col, 0), errors="coerce").fillna(0.0)
    return unsup
