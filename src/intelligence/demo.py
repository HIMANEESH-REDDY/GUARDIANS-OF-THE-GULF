"""Deterministic synthetic scene used for the demo and end-to-end tests.

The scene is generated from a fixed seed: sea clutter, a coastline, known
vessel echoes, and a handful of small bright false alarms. It is explicitly
labelled synthetic everywhere it surfaces.
"""

from __future__ import annotations

from typing import Any

import numpy as np

DEMO_BOUNDS = {"south": 25.620, "west": 55.800, "north": 25.660, "east": 55.840}
DEMO_WIDTH = 384
DEMO_HEIGHT = 384
DEMO_PIXEL_SIZE_M = 10.0

# (pixel x, pixel y, length px, width px, heading deg, intensity)
_DEMO_ECHOES = [
    (120, 150, 34, 8, 90.0, 1.0),
    (238, 130, 26, 7, 112.0, 0.92),
    (300, 250, 44, 11, 205.0, 0.98),
    (172, 300, 20, 6, 340.0, 0.86),
    (86, 236, 18, 6, 70.0, 0.8),
]

_DEMO_SPECKS = [
    (40, 40, 2), (330, 60, 2), (60, 330, 1), (350, 330, 3), (205, 30, 2),
    (30, 200, 1), (360, 180, 2), (250, 320, 1), (110, 60, 2),
]


def _draw_echo(canvas: np.ndarray, cx: int, cy: int, length: float, width: float, heading: float, intensity: float) -> None:
    yy, xx = np.mgrid[0:canvas.shape[0], 0:canvas.shape[1]]
    dx = xx - cx
    dy = yy - cy
    theta = np.radians(heading)
    # Compass heading: north is -y, east is +x.
    along = dx * np.sin(theta) - dy * np.cos(theta)
    across = dx * np.cos(theta) + dy * np.sin(theta)
    # Compact flat-top rectangle with one-pixel soft edges, plus a faint wake.
    edge_along = 1.0 / (1.0 + np.exp(-(abs(along) - length / 2.0) / 0.9))
    edge_across = 1.0 / (1.0 + np.exp(-(abs(across) - width / 2.0) / 0.8))
    body = (1.0 - edge_along) * (1.0 - edge_across)
    wake = np.exp(-0.5 * (((along + length * 0.8) / max(length / 3.0, 1.0)) ** 2 + (across / max(width / 1.8, 1.0)) ** 2))
    canvas += (1.15 * intensity) * body + (0.12 * intensity) * wake


def build_demo_scene(seed: int = 20261212) -> dict[str, Any]:
    """Return the synthetic SAR scene plus matching AIS tracks and fences."""
    rng = np.random.default_rng(seed)
    height, width = DEMO_HEIGHT, DEMO_WIDTH

    # Multiplicative sea clutter (gamma distributed speckle, multi-look).
    clutter = rng.gamma(shape=4.0, scale=0.018, size=(height, width))
    image = clutter.astype(np.float64)

    # Coastline in the north-west: bright, textured land.
    land = np.zeros((height, width), dtype=bool)
    yy, xx = np.mgrid[0:height, 0:width]
    coast = 92 + 0.16 * xx + 9 * np.sin(xx / 28.0)
    land = (yy < coast) & (xx < 250)
    land_texture = rng.gamma(shape=3.5, scale=0.06, size=(height, width))
    image[land] = 0.38 + land_texture[land]

    # Small bright specks: classic CFAR false alarms.
    for x, y, size in _DEMO_SPECKS:
        image[max(0, y - 1) : y + 2, max(0, x - 1) : x + 2] += rng.uniform(0.25, 0.5)

    for echo in _DEMO_ECHOES:
        _draw_echo(image, *echo)

    image = np.clip(image, 0.0, 1.6)

    tracks = _demo_tracks()
    fences = [
        {
            "id": "mpa-demo-1",
            "name": "Gulf Protected Coastal Zone (synthetic)",
            "kind": "mpa",
            "polygon": [
                [25.6255, 55.8040],
                [25.6420, 55.8060],
                [25.6410, 55.8380],
                [25.6170, 55.8300],
            ],
            "notes": "Synthetic MPA used to exercise geofence rules.",
        }
    ]
    return {
        "scene_id": "demo-gulf-sar-001",
        "observed_at": "2026-12-12T10:30:00Z",
        "image": image,
        "bounds": dict(DEMO_BOUNDS),
        "pixel_size_m": DEMO_PIXEL_SIZE_M,
        "tracks": tracks,
        "geofences": fences,
        "ground_truth_pixels": [
            {"x": echo[0], "y": echo[1], "length_px": echo[2], "heading_deg": echo[4]}
            for echo in _DEMO_ECHOES
        ],
        "synthetic": True,
        "notes": [
            "Synthetic SAR scene (fixed seed) for the STARFORGE demo.",
            "Not Sentinel-1 imagery and not a real vessel observation.",
        ],
    }


def pixel_to_latlon(x: float, y: float) -> tuple[float, float]:
    b = DEMO_BOUNDS
    lon = b["west"] + (b["east"] - b["west"]) * (x / (DEMO_WIDTH - 1))
    lat = b["north"] - (b["north"] - b["south"]) * (y / (DEMO_HEIGHT - 1))
    return lat, lon


def _demo_tracks() -> list[dict[str, Any]]:
    """AIS histories positioned around the synthetic echoes.

    Includes a clean transit, a reporting gap, a loitering fishing vessel and
    an AIS-only vessel with no SAR echo.
    """
    # Vessel 1: clean eastbound transit through the first echo at scene time.
    p1 = []
    for x, y, stamp in [
        (89, 150, "2026-12-12T10:20:00Z"),
        (120, 150, "2026-12-12T10:30:00Z"),
        (151, 150, "2026-12-12T10:40:00Z"),
    ]:
        lat, lon = pixel_to_latlon(x, y)
        p1.append(
            {
                "latitude": lat,
                "longitude": lon,
                "observed_at": stamp,
                "speed_knots": 1.2,
                "course_deg": 90.0,
            }
        )

    # Vessel 2: loitering inside the synthetic MPA, then a 7-hour gap.
    p2 = []
    base_lat, base_lon = 25.6265, 55.8115
    for index in range(6):
        p2.append(
            {
                "latitude": base_lat + 0.002 * index,
                "longitude": base_lon + 0.004 * index,
                "observed_at": f"2026-12-12T0{index}:00:00Z",
                "speed_knots": 0.6 if index < 4 else 2.0,
                "course_deg": 90.0,
            }
        )
    p2.append(
        {
            "latitude": base_lat + 0.03,
            "longitude": base_lon + 0.09,
            "observed_at": "2026-12-12T11:00:00Z",
            "speed_knots": 8.4,
            "course_deg": 88.0,
        }
    )

    # Vessel 3: AIS-only transit that has no SAR echo (unmatched AIS is not an alert).
    p3 = []
    for index in range(5):
        lat, lon = pixel_to_latlon(40 + index * 3, 190 + index * 2)
        p3.append(
            {
                "latitude": lat,
                "longitude": lon,
                "observed_at": f"2026-12-12T10:{index * 12:02d}:00Z",
                "speed_knots": 0.2,
                "course_deg": 160.0,
            }
        )

    # Vessel 4: a second AIS track close to the first echo, producing an
    # intentionally ambiguous correlation rather than a clean match.
    p4 = []
    for lat, lon, stamp in [
        (25.6439, 55.8123, "2026-12-12T10:20:00Z"),
        (25.6442, 55.8129, "2026-12-12T10:30:00Z"),
        (25.6445, 55.8135, "2026-12-12T10:40:00Z"),
    ]:
        p4.append(
            {
                "latitude": lat,
                "longitude": lon,
                "observed_at": stamp,
                "speed_knots": 1.5,
                "course_deg": 85.0,
            }
        )

    return [
        {
            "vessel_id": "demo-vessel-1",
            "name": "GULF MERIDIAN",
            "mmsi": "470100301",
            "category": "cargo",
            "points": p1,
        },
        {
            "vessel_id": "demo-vessel-2",
            "name": "CORAL DAWN",
            "mmsi": "419300712",
            "category": "fishing",
            "points": p2,
        },
        {
            "vessel_id": "demo-vessel-3",
            "name": "SEA LANTERN",
            "mmsi": "563200144",
            "category": "tanker",
            "points": p3,
        },
        {
            "vessel_id": "demo-vessel-4",
            "name": "NIGHT HERON",
            "mmsi": "470100877",
            "category": "other",
            "points": p4,
        },
    ]
