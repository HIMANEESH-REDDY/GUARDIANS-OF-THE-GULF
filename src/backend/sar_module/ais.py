import csv
from datetime import datetime
from pathlib import Path

ALIASES = {
    "mmsi": {"mmsi", "maritime_mobile_service_identity"},
    "vessel_name": {"vessel_name", "shipname", "name", "vessel"},
    "latitude": {"latitude", "lat"},
    "longitude": {"longitude", "lon", "lng"},
    "observed_at": {"timestamp", "time", "datetime", "basedatetime", "observed_at", "date_time"},
    "speed_knots": {"speed", "sog", "speed_knots"},
    "course_deg": {"course", "cog", "course_deg"},
}

def _normal(s):
    return "".join(ch for ch in (s or "").strip().lower() if ch.isalnum() or ch == "_")

def _parse_time(value):
    if not value:
        return None
    value = value.strip().replace("Z", "+00:00")
    try:
        return datetime.fromisoformat(value).isoformat()
    except ValueError:
        for fmt in ("%Y-%m-%d %H:%M:%S", "%m/%d/%Y %H:%M", "%Y/%m/%d %H:%M:%S"):
            try:
                return datetime.strptime(value, fmt).isoformat()
            except ValueError:
                pass
    return None

def parse_ais_csv(path: Path):
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        if not reader.fieldnames:
            raise ValueError("CSV has no header row.")
        normalized = {_normal(h): h for h in reader.fieldnames}
        cols = {}
        for key, names in ALIASES.items():
            for alias in names:
                if alias in normalized:
                    cols[key] = normalized[alias]
                    break
        if "latitude" not in cols or "longitude" not in cols:
            raise ValueError("AIS CSV must contain latitude and longitude columns.")
        rows, errors, warnings = [], [], []
        for line, raw in enumerate(reader, start=2):
            try:
                lat = float(raw[cols["latitude"]]); lon = float(raw[cols["longitude"]])
                if not (-90 <= lat <= 90 and -180 <= lon <= 180):
                    raise ValueError("coordinates out of range")
                ts = _parse_time(raw.get(cols.get("observed_at", ""), "")) if "observed_at" in cols else None
                def number(k):
                    if k not in cols or not raw.get(cols[k], "").strip(): return None
                    return float(raw[cols[k]])
                rows.append({
                    "mmsi": raw.get(cols.get("mmsi", ""), "").strip() or None,
                    "vessel_name": raw.get(cols.get("vessel_name", ""), "").strip() or None,
                    "latitude": lat, "longitude": lon, "observed_at": ts,
                    "speed_knots": number("speed_knots"), "course_deg": number("course_deg")
                })
                if "observed_at" in cols and not ts:
                    warnings.append(f"Row {line}: timestamp missing or unrecognized.")
            except Exception as exc:
                errors.append(f"Row {line}: {exc}")
        return rows, errors, warnings
