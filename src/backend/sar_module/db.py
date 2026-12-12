import sqlite3
from contextlib import contextmanager
from .config import module_paths

_, _, DB_PATH = module_paths()

SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
 distance_tolerance_km REAL NOT NULL, time_tolerance_minutes REAL NOT NULL,
 synthetic INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS scenes (
 id TEXT PRIMARY KEY, session_id TEXT NOT NULL, filename TEXT NOT NULL,
 stored_name TEXT NOT NULL, file_format TEXT NOT NULL, file_size_bytes INTEGER NOT NULL,
 sha256 TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
 acquired_at TEXT, min_lat REAL, min_lon REAL, max_lat REAL, max_lon REAL,
 synthetic INTEGER NOT NULL DEFAULT 0,
 FOREIGN KEY(session_id) REFERENCES sessions(id)
);
CREATE TABLE IF NOT EXISTS ais_records (
 id TEXT PRIMARY KEY, session_id TEXT NOT NULL, mmsi TEXT, vessel_name TEXT,
 latitude REAL NOT NULL, longitude REAL NOT NULL, observed_at TEXT,
 speed_knots REAL, course_deg REAL, source_file TEXT NOT NULL,
 synthetic INTEGER NOT NULL DEFAULT 0,
 FOREIGN KEY(session_id) REFERENCES sessions(id)
);
CREATE TABLE IF NOT EXISTS detections (
 id TEXT PRIMARY KEY, session_id TEXT NOT NULL, scene_id TEXT NOT NULL,
 pixel_x REAL NOT NULL, pixel_y REAL NOT NULL, bbox_json TEXT NOT NULL,
 latitude REAL, longitude REAL, confidence REAL NOT NULL,
 area_pixels INTEGER NOT NULL, detection_source TEXT NOT NULL,
 synthetic INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
 FOREIGN KEY(session_id) REFERENCES sessions(id),
 FOREIGN KEY(scene_id) REFERENCES scenes(id)
);
CREATE TABLE IF NOT EXISTS matches (
 id TEXT PRIMARY KEY, session_id TEXT NOT NULL, scene_id TEXT NOT NULL,
 detection_id TEXT NOT NULL, ais_id TEXT, mmsi TEXT, vessel_name TEXT,
 classification TEXT NOT NULL, confidence REAL NOT NULL,
 distance_km REAL, time_delta_minutes REAL, reason TEXT NOT NULL,
 review_status TEXT NOT NULL DEFAULT 'new', analyst_notes TEXT NOT NULL DEFAULT '',
 updated_at TEXT NOT NULL,
 FOREIGN KEY(session_id) REFERENCES sessions(id)
);
"""

def init_db():
    with sqlite3.connect(DB_PATH) as con:
        con.executescript(SCHEMA)

@contextmanager
def connection():
    init_db()
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    try:
        yield con
        con.commit()
    finally:
        con.close()
