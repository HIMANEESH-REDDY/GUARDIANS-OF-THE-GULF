"""Marine Protected Area (MPA) GeoJSON loading, validation, and spatial proximity checks."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from src.backend.sar_module.matching import haversine_km

DEFAULT_MPA_GEOJSON = Path(__file__).resolve().parent / "data" / "unesco_whmp_indian_ocean.geojson"

MPA_DEFAULT_METADATA = {
    "source_name": "UNESCO World Heritage Marine Programme (via Flanders Marine Institute / VLIZ MarineRegions WFS)",
    "layer_id": "MarineRegions:worldheritagemarineprogramme",
    "crs": "EPSG:4326 (WGS84)",
    "retrieved_at": "2026-12-13",
    "license": "CC-BY 4.0 (MarineRegions / VLIZ & UNESCO World Heritage Centre)",
    "coverage": "Indian Ocean, Red Sea, Arabian Sea, Bay of Bengal & Coral Triangle (BBOX 25E–130E, 25S–35N)",
    "note": "Presence inside or near an MPA provides conservation context only and is not proof of illegal activity.",
}


@dataclass(frozen=True)
class _PolygonShape:
    name: str
    country: str
    ref_id: str
    area_km2: float | None
    source_url: str | None
    bbox: tuple[float, float, float, float]  # min_lon, min_lat, max_lon, max_lat
    rings: list[list[tuple[float, float]]]  # [exterior, *holes]


def _validate_ring(ring: Any) -> list[tuple[float, float]]:
    if not isinstance(ring, list) or len(ring) < 3:
        raise ValueError("Polygon ring must contain at least 3 coordinates.")
    pts: list[tuple[float, float]] = []
    for coord in ring:
        if not isinstance(coord, (list, tuple)) or len(coord) < 2:
            raise ValueError("Coordinate must be [longitude, latitude].")
        lon = float(coord[0])
        lat = float(coord[1])
        if not (math.isfinite(lon) and math.isfinite(lat)):
            raise ValueError("GeoJSON coordinate is not finite.")
        if not (-180.0 <= lon <= 180.0 and -90.0 <= lat <= 90.0):
            raise ValueError(f"GeoJSON coordinate out of WGS84 range: [{lon}, {lat}].")
        pts.append((lon, lat))
    return pts


def validate_mpa_geojson(data: Any) -> tuple[dict[str, Any], list[_PolygonShape]]:
    """Validate a GeoJSON FeatureCollection in WGS84 and parse polygon rings."""
    if not isinstance(data, dict) or data.get("type") != "FeatureCollection":
        raise ValueError("MPA boundary payload must be a GeoJSON FeatureCollection.")
    raw_features = data.get("features")
    if not isinstance(raw_features, list):
        raise ValueError("GeoJSON FeatureCollection must contain a 'features' list.")

    crs = data.get("crs")
    if isinstance(crs, dict):
        crs_name = str(crs.get("properties", {}).get("name", "")).upper()
        if crs_name and "4326" not in crs_name and "CRS84" not in crs_name and "WGS84" not in crs_name:
            raise ValueError(f"Unsupported GeoJSON CRS '{crs_name}'. Expected WGS84 / EPSG:4326.")

    clean_features: list[dict[str, Any]] = []
    shapes: list[_PolygonShape] = []
    for idx, feat in enumerate(raw_features):
        if not isinstance(feat, dict) or feat.get("type") != "Feature":
            raise ValueError(f"Feature at index {idx} is invalid.")
        geom = feat.get("geometry")
        if not isinstance(geom, dict):
            raise ValueError(f"Feature {idx} missing geometry.")
        gtype = geom.get("type")
        coords = geom.get("coordinates")
        if gtype not in {"Polygon", "MultiPolygon"} or not isinstance(coords, list):
            raise ValueError(f"Feature {idx} geometry must be Polygon or MultiPolygon.")

        props = feat.get("properties") if isinstance(feat.get("properties"), dict) else {}
        name = str(
            props.get("full_name")
            or props.get("name")
            or props.get("SITE_NAME")
            or f"MPA Site {idx + 1}"
        ).strip()
        country = str(props.get("country") or props.get("ISO3") or "International / Unspecified").strip()
        ref_id = str(props.get("refid") or props.get("mrgid") or props.get("id") or f"mpa-{idx + 1}")
        area_raw = props.get("area_km2")
        try:
            area_km2 = float(area_raw) if area_raw is not None and area_raw != "" else None
        except (TypeError, ValueError):
            area_km2 = None
        source_url = str(props.get("url")) if props.get("url") else None

        polygons = [coords] if gtype == "Polygon" else coords
        for poly in polygons:
            if not isinstance(poly, list) or not poly:
                continue
            parsed_rings = [_validate_ring(r) for r in poly]
            ext = parsed_rings[0]
            lons = [p[0] for p in ext]
            lats = [p[1] for p in ext]
            shapes.append(
                _PolygonShape(
                    name=name,
                    country=country,
                    ref_id=ref_id,
                    area_km2=area_km2,
                    source_url=source_url,
                    bbox=(min(lons), min(lats), max(lons), max(lats)),
                    rings=parsed_rings,
                )
            )
        clean_features.append(feat)

    normalized = {
        "type": "FeatureCollection",
        "features": clean_features,
    }
    return normalized, shapes


def _point_in_ring(lon: float, lat: float, ring: list[tuple[float, float]]) -> bool:
    inside = False
    n = len(ring)
    if n < 3:
        return False
    j = n - 1
    for i in range(n):
        xi, yi = ring[i]
        xj, yj = ring[j]
        intersects = ((yi > lat) != (yj > lat)) and (
            lon < (xj - xi) * (lat - yi) / ((yj - yi) if (yj != yi) else 1e-12) + xi
        )
        if intersects:
            inside = not inside
        j = i
    return inside


def _point_in_shape(lon: float, lat: float, shape: _PolygonShape) -> bool:
    min_lon, min_lat, max_lon, max_lat = shape.bbox
    if not (min_lon <= lon <= max_lon and min_lat <= lat <= max_lat):
        return False
    if not _point_in_ring(lon, lat, shape.rings[0]):
        return False
    for hole in shape.rings[1:]:
        if _point_in_ring(lon, lat, hole):
            return False
    return True


def _point_to_segment_km(lon: float, lat: float, a: tuple[float, float], b: tuple[float, float]) -> float:
    ax, ay = a
    bx, by = b
    # Approximate projection in degree space scaled by cos(lat), then exact haversine to projected point.
    cos_lat = max(math.cos(math.radians(lat)), 0.15)
    dx = (bx - ax) * cos_lat
    dy = by - ay
    denom = dx * dx + dy * dy
    if denom <= 1e-16:
        return haversine_km(lat, lon, ay, ax)
    t = max(0.0, min(1.0, (((lon - ax) * cos_lat) * dx + (lat - ay) * dy) / denom))
    proj_lon = ax + t * (bx - ax)
    proj_lat = ay + t * (by - ay)
    return haversine_km(lat, lon, proj_lat, proj_lon)


def _approx_bbox_distance_km(lon: float, lat: float, bbox: tuple[float, float, float, float]) -> float:
    min_lon, min_lat, max_lon, max_lat = bbox
    clamped_lon = min(max(lon, min_lon), max_lon)
    clamped_lat = min(max(lat, min_lat), max_lat)
    return haversine_km(lat, lon, clamped_lat, clamped_lon)


class MpaCatalogService:
    """Manages loaded MPA GeoJSON boundaries and performs WGS84 spatial checks."""

    def __init__(self, bundled_path: Path = DEFAULT_MPA_GEOJSON, custom_path: Path | None = None) -> None:
        self.bundled_path = Path(bundled_path)
        self.custom_path = Path(custom_path) if custom_path else None
        self._geojson: dict[str, Any] = {"type": "FeatureCollection", "features": []}
        self._shapes: list[_PolygonShape] = []
        self._metadata: dict[str, Any] = {"available": False, "feature_count": 0}

    @property
    def available(self) -> bool:
        return len(self._shapes) > 0

    def load(self) -> None:
        if self.custom_path and self.custom_path.exists():
            raw = json.loads(self.custom_path.read_text(encoding="utf-8"))
            custom_meta = raw.get("_metadata") if isinstance(raw, dict) else None
            fc, shapes = validate_mpa_geojson(raw)
            self._geojson = fc
            self._shapes = shapes
            self._metadata = {
                "available": len(shapes) > 0,
                "feature_count": len(fc["features"]),
                "source_name": (custom_meta or {}).get("source_name", "Custom uploaded MPA GeoJSON"),
                "crs": "EPSG:4326 (WGS84)",
                "license": (custom_meta or {}).get("license", "User-supplied boundary file"),
                "retrieved_at": (custom_meta or {}).get("retrieved_at", "Uploaded in workspace"),
                "note": MPA_DEFAULT_METADATA["note"],
            }
            return

        if self.bundled_path.exists():
            raw = json.loads(self.bundled_path.read_text(encoding="utf-8"))
            fc, shapes = validate_mpa_geojson(raw)
            self._geojson = fc
            self._shapes = shapes
            self._metadata = {
                "available": len(shapes) > 0,
                "feature_count": len(fc["features"]),
                **MPA_DEFAULT_METADATA,
            }
            return

        self._geojson = {"type": "FeatureCollection", "features": []}
        self._shapes = []
        self._metadata = {
            "available": False,
            "feature_count": 0,
            "source_name": None,
            "note": "No MPA boundary dataset loaded. Upload a valid WGS84 GeoJSON boundary file to enable MPA checks.",
        }

    def save_custom_geojson(self, raw_data: dict[str, Any], source_name: str = "Uploaded MPA GeoJSON") -> dict[str, Any]:
        fc, shapes = validate_mpa_geojson(raw_data)
        if self.custom_path:
            self.custom_path.parent.mkdir(parents=True, exist_ok=True)
            to_save = {**fc, "_metadata": {"source_name": source_name}}
            self.custom_path.write_text(json.dumps(to_save), encoding="utf-8")
        self._geojson = fc
        self._shapes = shapes
        self._metadata = {
            "available": len(shapes) > 0,
            "feature_count": len(fc["features"]),
            "source_name": source_name,
            "crs": "EPSG:4326 (WGS84)",
            "license": "User-supplied GeoJSON",
            "note": MPA_DEFAULT_METADATA["note"],
        }
        return self._metadata

    def get_boundaries_payload(self) -> dict[str, Any]:
        return {
            "metadata": self._metadata,
            "geojson": self._geojson,
        }

    def check_point(self, latitude: float | None, longitude: float | None, buffer_km: float = 25.0) -> dict[str, Any]:
        if latitude is None or longitude is None or not (
            math.isfinite(latitude) and math.isfinite(longitude)
        ):
            return {
                "available": self.available,
                "status": "unavailable_coordinates",
                "inside_mpa": False,
                "near_mpa": False,
                "mpa_name": None,
                "nearest_mpa_name": None,
                "distance_km": None,
                "explanation": "Coordinates missing; cannot evaluate MPA proximity.",
            }
        if not self.available:
            return {
                "available": False,
                "status": "no_boundary_data",
                "inside_mpa": False,
                "near_mpa": False,
                "mpa_name": None,
                "nearest_mpa_name": None,
                "distance_km": None,
                "explanation": "MPA boundary dataset is not loaded; proximity warnings disabled.",
            }

        for shape in self._shapes:
            if _point_in_shape(longitude, latitude, shape):
                return {
                    "available": True,
                    "status": "inside_mpa",
                    "inside_mpa": True,
                    "near_mpa": True,
                    "mpa_name": shape.name,
                    "mpa_country": shape.country,
                    "nearest_mpa_name": shape.name,
                    "distance_km": 0.0,
                    "explanation": (
                        f"Observation falls within {shape.name} ({shape.country}). "
                        "Contextual conservation overlap only — not proof of unauthorized activity."
                    ),
                }

        # Find nearest boundary edge distance
        best_shape: _PolygonShape | None = None
        best_dist = float("inf")
        ranked = sorted(self._shapes, key=lambda s: _approx_bbox_distance_km(longitude, latitude, s.bbox))
        for shape in ranked:
            if _approx_bbox_distance_km(longitude, latitude, shape.bbox) > best_dist:
                break
            ring = shape.rings[0]
            for i in range(len(ring)):
                a = ring[i]
                b = ring[(i + 1) % len(ring)]
                d = _point_to_segment_km(longitude, latitude, a, b)
                if d < best_dist:
                    best_dist = d
                    best_shape = shape

        dist_round = round(best_dist, 2) if math.isfinite(best_dist) else None
        is_near = dist_round is not None and dist_round <= buffer_km
        nearest_name = best_shape.name if best_shape else None
        return {
            "available": True,
            "status": "near_mpa" if is_near else "outside_mpa",
            "inside_mpa": False,
            "near_mpa": is_near,
            "mpa_name": nearest_name if is_near else None,
            "mpa_country": best_shape.country if best_shape and is_near else None,
            "nearest_mpa_name": nearest_name,
            "distance_km": dist_round,
            "explanation": (
                f"Observation is {dist_round:.2f} km from {nearest_name} boundary (within {buffer_km:.0f} km buffer). Contextual proximity only."
                if is_near and dist_round is not None and nearest_name
                else (
                    f"Outside loaded MPA polygons (nearest: {nearest_name} at {dist_round:.1f} km)."
                    if dist_round is not None and nearest_name
                    else "Outside loaded MPA polygons."
                )
            ),
        }
