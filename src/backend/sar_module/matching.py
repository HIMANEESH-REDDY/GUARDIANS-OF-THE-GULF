from datetime import datetime
from math import radians, sin, cos, asin, sqrt
import json, uuid
from .db import connection

def haversine_km(lat1, lon1, lat2, lon2):
    p1,p2 = radians(lat1),radians(lat2)
    dlat,dlon = radians(lat2-lat1),radians(lon2-lon1)
    a = sin(dlat/2)**2 + cos(p1)*cos(p2)*sin(dlon/2)**2
    return 6371.0088 * 2 * asin(sqrt(a))

def _time_delta(a, b):
    if not a or not b: return None
    try:
        return abs((datetime.fromisoformat(a.replace("Z","+00:00")) -
                    datetime.fromisoformat(b.replace("Z","+00:00"))).total_seconds()) / 60
    except Exception:
        return None

def run_matching(session_id, distance_tolerance_km, time_tolerance_minutes):
    now_rows = []
    with connection() as con:
        detections = con.execute("SELECT d.*,s.acquired_at FROM detections d JOIN scenes s ON s.id=d.scene_id WHERE d.session_id=?", (session_id,)).fetchall()
        ais = con.execute("SELECT * FROM ais_records WHERE session_id=?", (session_id,)).fetchall()
        con.execute("DELETE FROM matches WHERE session_id=?", (session_id,))
        for d in detections:
            if d["latitude"] is None or d["longitude"] is None:
                classification, reason, best, dist, td, conf = "Insufficient Data", "Scene has no geographic bounds; pixel detection cannot be geolocated.", None, None, None, 0.0
            else:
                candidates = []
                for a in ais:
                    distance = haversine_km(d["latitude"], d["longitude"], a["latitude"], a["longitude"])
                    delta = _time_delta(d["acquired_at"], a["observed_at"])
                    # Without timestamps, spatial proximity alone is not enough to assert a match.
                    if distance <= distance_tolerance_km and delta is not None and delta <= time_tolerance_minutes:
                        candidates.append((distance + delta/60.0, a, distance, delta))
                if candidates:
                    _, best, dist, td = min(candidates, key=lambda x:x[0])
                    classification, reason = "Consistent Observation", "At least one AIS record falls within the configured spatial and temporal tolerances."
                    conf = max(0.0, min(1.0, 1.0 - 0.5*(dist/distance_tolerance_km) - 0.5*(td/time_tolerance_minutes)))
                elif not ais:
                    classification, reason, best, dist, td, conf = "Insufficient Data", "No AIS records were imported for this session.", None, None, None, 0.0
                elif not d["acquired_at"] or not any(a["observed_at"] for a in ais):
                    classification, reason, best, dist, td, conf = "Insufficient Data", "Timestamp information is unavailable; temporal matching cannot be evaluated.", None, None, None, 0.0
                else:
                    classification, reason, best, dist, td, conf = "Potential Anomaly", "No AIS record was found within the configured spatial and temporal tolerances. This is a review candidate, not proof of illegal activity.", None, None, None, 0.55
            mid = str(uuid.uuid4())
            con.execute("""INSERT INTO matches
            (id,session_id,scene_id,detection_id,ais_id,mmsi,vessel_name,classification,confidence,distance_km,time_delta_minutes,reason,updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))""",
            (mid,session_id,d["scene_id"],d["id"],best["id"] if best else None,
             best["mmsi"] if best else None,best["vessel_name"] if best else None,
             classification,conf,dist,td,reason))
            now_rows.append({"id":mid,"detection_id":d["id"],"classification":classification,"confidence":conf,"reason":reason})
    return now_rows
