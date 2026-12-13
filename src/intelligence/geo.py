"""Pure-Python geodesy helpers shared by the deterministic engines."""

from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Iterable, Sequence

EARTH_RADIUS_M = 6_371_008.8


def parse_time(value: str | datetime) -> datetime:
    """Parse an ISO-8601 timestamp into an aware UTC datetime."""
    if isinstance(value, datetime):
        dt = value
    else:
        text = value.strip()
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def iso_utc(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in metres."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = phi2 - phi1
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(a)))


def bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Initial great-circle bearing in degrees [0, 360)."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dlambda = math.radians(lon2 - lon1)
    y = math.sin(dlambda) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlambda)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def angular_difference_deg(a: float, b: float) -> float:
    """Smallest absolute difference between two bearings, in degrees."""
    diff = abs((a - b + 180.0) % 360.0 - 180.0)
    return diff


def offset_point(lat: float, lon: float, bearing: float, distance_m: float) -> tuple[float, float]:
    """Move a point by a distance along a bearing."""
    if distance_m == 0:
        return lat, lon
    delta = distance_m / EARTH_RADIUS_M
    theta = math.radians(bearing)
    phi1 = math.radians(lat)
    lambda1 = math.radians(lon)
    sin_phi2 = math.sin(phi1) * math.cos(delta) + math.cos(phi1) * math.sin(delta) * math.cos(theta)
    phi2 = math.asin(max(-1.0, min(1.0, sin_phi2)))
    lambda2 = lambda1 + math.atan2(
        math.sin(theta) * math.sin(delta) * math.cos(phi1),
        math.cos(delta) - math.sin(phi1) * math.sin(phi2),
    )
    return math.degrees(phi2), ((math.degrees(lambda2) + 540.0) % 360.0) - 180.0


def interpolate_position(
    lat1: float, lon1: float, t1: datetime,
    lat2: float, lon2: float, t2: datetime,
    at: datetime,
) -> tuple[float, float, float] | None:
    """Linear interpolation between two fixes.

    Returns (lat, lon, uncertainty_m) where uncertainty grows with the
    distance the vessel could have travelled while unheard.
    """
    total = (t2 - t1).total_seconds()
    if total <= 0:
        return None
    elapsed = (at - t1).total_seconds()
    if elapsed < 0 or elapsed > total:
        return None
    frac = elapsed / total
    lat = lat1 + (lat2 - lat1) * frac
    lon = lon1 + (lon2 - lon1) * frac
    segment_m = haversine_m(lat1, lon1, lat2, lon2)
    return lat, lon, segment_m * 0.5


def point_in_polygon(lat: float, lon: float, polygon: Sequence[Sequence[float]]) -> bool:
    """Ray-casting point-in-polygon. Polygon is [[lat, lon], ...]."""
    inside = False
    n = len(polygon)
    if n < 3:
        return False
    j = n - 1
    for i in range(n):
        yi, xi = polygon[i][0], polygon[i][1]
        yj, xj = polygon[j][0], polygon[j][1]
        if ((yi > lat) != (yj > lat)) and (
            lon < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi
        ):
            inside = not inside
        j = i
    return inside


def polygon_centroid(polygon: Iterable[Sequence[float]]) -> tuple[float, float]:
    points = list(polygon)
    if not points:
        return 0.0, 0.0
    return (
        sum(p[0] for p in points) / len(points),
        sum(p[1] for p in points) / len(points),
    )


def bbox_polygon(bounds: "GeoBoundsLike") -> list[list[float]]:
    return [
        [bounds.south, bounds.west],
        [bounds.south, bounds.east],
        [bounds.north, bounds.east],
        [bounds.north, bounds.west],
    ]


class GeoBoundsLike:
    south: float
    west: float
    north: float
    east: float


def pixel_to_latlon(
    x: float,
    y: float,
    width: int,
    height: int,
    south: float,
    west: float,
    north: float,
    east: float,
) -> tuple[float, float]:
    """Map pixel (col, row) to lat/lon for a north-up affine scene."""
    if width <= 1 or height <= 1:
        return (south + north) / 2, (west + east) / 2
    lon = west + (east - west) * (x / (width - 1))
    lat = north - (north - south) * (y / (height - 1))
    return lat, lon


def percentile(values: Iterable[float], q: float) -> float:
    """Linear-interpolated percentile without numpy."""
    ordered = sorted(values)
    if not ordered:
        return 0.0
    if len(ordered) == 1:
        return float(ordered[0])
    pos = (len(ordered) - 1) * max(0.0, min(1.0, q))
    lo = int(math.floor(pos))
    hi = int(math.ceil(pos))
    if lo == hi:
        return float(ordered[lo])
    frac = pos - lo
    return float(ordered[lo] * (1 - frac) + ordered[hi] * frac)
