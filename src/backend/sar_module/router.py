from fastapi import APIRouter, UploadFile, File, Form, HTTPException
from pathlib import Path
from datetime import datetime, timezone
import hashlib, json, uuid, shutil

from .config import module_paths, MAX_UPLOAD_BYTES, ALLOWED_SUFFIXES
from .db import connection, init_db
from .schemas import SessionCreate, DetectionSettings, MatchSettings, ReviewUpdate
from .imaging import load_image, cfar_candidates
from .ais import parse_ais_csv
from .matching import run_matching

def create_sar_router():
    router = APIRouter(prefix="/api/sar", tags=["Historical SAR + AIS"])
    root, uploads, _ = module_paths()
    init_db()

    @router.post("/sessions")
    def create_session(payload: SessionCreate):
        sid = str(uuid.uuid4()); now = datetime.now(timezone.utc).isoformat()
        with connection() as con:
            con.execute("""INSERT INTO sessions VALUES (?,?,?,?,?,?,?)""",
                (sid,payload.name,payload.description,payload.distance_tolerance_km,
                 payload.time_tolerance_minutes,int(payload.synthetic),now))
        return {"id":sid,"name":payload.name,"status":"created","created_at":now}

    @router.get("/sessions")
    def list_sessions():
        with connection() as con:
            rows = con.execute("SELECT * FROM sessions ORDER BY created_at DESC").fetchall()
        return [dict(r) for r in rows]

    @router.post("/sessions/{session_id}/scenes")
    async def upload_scene(session_id: str, file: UploadFile = File(...),
                           acquired_at: str | None = Form(default=None),
                           min_lat: float | None = Form(default=None), min_lon: float | None = Form(default=None),
                           max_lat: float | None = Form(default=None), max_lon: float | None = Form(default=None),
                           synthetic: bool = Form(default=False)):
        suffix = Path(file.filename or "").suffix.lower()
        if suffix not in ALLOWED_SUFFIXES:
            raise HTTPException(415, "Supported formats: TIFF, GeoTIFF, PNG, JPG.")
        with connection() as con:
            if not con.execute("SELECT 1 FROM sessions WHERE id=?", (session_id,)).fetchone():
                raise HTTPException(404, "Analysis session not found.")
        content = await file.read(MAX_UPLOAD_BYTES + 1)
        if len(content) > MAX_UPLOAD_BYTES:
            raise HTTPException(413, f"File exceeds {MAX_UPLOAD_BYTES // (1024*1024)} MB limit.")
        if not content:
            raise HTTPException(400, "Uploaded file is empty.")
        sha = hashlib.sha256(content).hexdigest()
        scene_id = str(uuid.uuid4()); stored = f"{scene_id}{suffix}"
        target = uploads / stored
        target.write_bytes(content)
        try:
            import numpy as np
            arr = load_image(target); height, width = arr.shape
        except Exception as exc:
            target.unlink(missing_ok=True)
            raise HTTPException(422, f"Image validation failed: {exc}") from exc
        bounds = [min_lat,min_lon,max_lat,max_lon]
        if any(v is not None for v in bounds):
            if any(v is None for v in bounds) or not (-90 <= min_lat <= max_lat <= 90) or not (-180 <= min_lon <= max_lon <= 180):
                target.unlink(missing_ok=True)
                raise HTTPException(422, "Provide valid complete geographic bounds: min_lat, min_lon, max_lat, max_lon.")
        with connection() as con:
            con.execute("""INSERT INTO scenes
            (id,session_id,filename,stored_name,file_format,file_size_bytes,sha256,width,height,acquired_at,min_lat,min_lon,max_lat,max_lon,synthetic)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (scene_id,session_id,file.filename,stored,suffix.lstrip("."),len(content),sha,width,height,
             acquired_at,min_lat,min_lon,max_lat,max_lon,int(synthetic)))
        return {"id":scene_id,"session_id":session_id,"filename":file.filename,"width":width,"height":height,
                "sha256":sha,"georeferenced":all(v is not None for v in bounds),
                "note":"Geographic bounds are required to convert pixel detections to latitude/longitude. No bounds were inferred."}

    @router.get("/sessions/{session_id}")
    def session_detail(session_id: str):
        with connection() as con:
            session = con.execute("SELECT * FROM sessions WHERE id=?", (session_id,)).fetchone()
            if not session: raise HTTPException(404, "Analysis session not found.")
            scenes = [dict(r) for r in con.execute("SELECT * FROM scenes WHERE session_id=?", (session_id,))]
            ais = [dict(r) for r in con.execute("SELECT * FROM ais_records WHERE session_id=?", (session_id,))]
            detections = [dict(r) for r in con.execute("SELECT * FROM detections WHERE session_id=?", (session_id,))]
            matches = [dict(r) for r in con.execute("SELECT * FROM matches WHERE session_id=?", (session_id,))]
        counts = {"total_scenes":len(scenes),"total_ais_records":len(ais),"total_detections":len(detections),
                  "consistent_observations":sum(m["classification"]=="Consistent Observation" for m in matches),
                  "potential_anomalies":sum(m["classification"]=="Potential Anomaly" for m in matches),
                  "insufficient_data":sum(m["classification"]=="Insufficient Data" for m in matches),
                  "reviewed_count":sum(m["review_status"]!="new" for m in matches)}
        return {"session":dict(session),"scenes":scenes,"ais_records":ais,"detections":detections,"matches":matches,"summary":counts}

    @router.post("/sessions/{session_id}/ais")
    async def import_ais(session_id: str, file: UploadFile = File(...), synthetic: bool = Form(default=False)):
        if Path(file.filename or "").suffix.lower() != ".csv":
            raise HTTPException(415, "AIS import must be a CSV file.")
        with connection() as con:
            if not con.execute("SELECT 1 FROM sessions WHERE id=?", (session_id,)).fetchone():
                raise HTTPException(404, "Analysis session not found.")
        content = await file.read(MAX_UPLOAD_BYTES + 1)
        if len(content) > MAX_UPLOAD_BYTES: raise HTTPException(413, "CSV exceeds upload size limit.")
        temp = uploads / f"ais-{uuid.uuid4()}.csv"; temp.write_bytes(content)
        try:
            rows, errors, warnings = parse_ais_csv(temp)
        except ValueError as exc:
            temp.unlink(missing_ok=True); raise HTTPException(422, str(exc))
        temp.unlink(missing_ok=True)
        imported = 0
        with connection() as con:
            for row in rows:
                con.execute("""INSERT INTO ais_records
                (id,session_id,mmsi,vessel_name,latitude,longitude,observed_at,speed_knots,course_deg,source_file,synthetic)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                (str(uuid.uuid4()),session_id,row["mmsi"],row["vessel_name"],row["latitude"],row["longitude"],
                 row["observed_at"],row["speed_knots"],row["course_deg"],file.filename,int(synthetic)))
                imported += 1
        return {"session_id":session_id,"imported_count":imported,"skipped_count":len(errors),
                "validation_errors":errors[:100],"validation_warnings":warnings[:100]}

    @router.post("/sessions/{session_id}/scenes/{scene_id}/detect")
    def detect_scene(session_id: str, scene_id: str, settings: DetectionSettings):
        with connection() as con:
            scene = con.execute("SELECT * FROM scenes WHERE id=? AND session_id=?", (scene_id,session_id)).fetchone()
        if not scene: raise HTTPException(404, "Scene not found in this session.")
        path = uploads / scene["stored_name"]
        if not path.exists(): raise HTTPException(410, "Uploaded image is missing from storage.")
        try:
            image = load_image(path)
            candidates = cfar_candidates(image, settings.sigma_threshold, settings.guard_radius,
                                         settings.background_radius, settings.min_area_px, settings.max_area_px)
        except Exception as exc:
            raise HTTPException(422, f"Detection failed: {exc}") from exc
        results=[]
        with connection() as con:
            for item in candidates:
                lat=lon=None
                if all(scene[k] is not None for k in ("min_lat","min_lon","max_lat","max_lon")):
                    lat = scene["max_lat"] - (item["pixel_y"] / max(1,scene["height"]-1)) * (scene["max_lat"]-scene["min_lat"])
                    lon = scene["min_lon"] + (item["pixel_x"] / max(1,scene["width"]-1)) * (scene["max_lon"]-scene["min_lon"])
                did=str(uuid.uuid4())
                con.execute("""INSERT INTO detections
                (id,session_id,scene_id,pixel_x,pixel_y,bbox_json,latitude,longitude,confidence,area_pixels,detection_source,synthetic,created_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (did,session_id,scene_id,item["pixel_x"],item["pixel_y"],json.dumps(item["bbox"]),lat,lon,
                 item["confidence"],item["area_pixels"],"experimental_cfar",scene["synthetic"],datetime.now(timezone.utc).isoformat()))
                results.append({"id":did,**item,"latitude":lat,"longitude":lon,"detection_source":"experimental_cfar"})
        return {"session_id":session_id,"scene_id":scene_id,"detector_kind":"experimental_cfar",
                "methodology_note":"Experimental local-background CFAR-like bright-target proposal detector. Candidates are not confirmed vessels; SAR speckle, coastlines, wakes and infrastructure can cause false positives. Human review is required.",
                "detection_count":len(results),"detections":results}

    @router.post("/sessions/{session_id}/match")
    def match_session(session_id: str, settings: MatchSettings):
        with connection() as con:
            session=con.execute("SELECT 1 FROM sessions WHERE id=?", (session_id,)).fetchone()
            if not session: raise HTTPException(404, "Analysis session not found.")
        rows=run_matching(session_id,settings.distance_tolerance_km,settings.time_tolerance_minutes)
        return {"session_id":session_id,"match_count":len(rows),"matches":rows,
                "warning":"A Potential Anomaly is an observation requiring review, not proof of illegal fishing."}

    @router.patch("/matches/{match_id}/review")
    def review_match(match_id: str, payload: ReviewUpdate):
        if payload.review_status is None and payload.analyst_notes is None:
            raise HTTPException(422, "Provide review_status or analyst_notes.")
        with connection() as con:
            row=con.execute("SELECT id FROM matches WHERE id=?", (match_id,)).fetchone()
            if not row: raise HTTPException(404, "Match not found.")
            if payload.review_status is not None:
                con.execute("UPDATE matches SET review_status=? WHERE id=?", (payload.review_status,match_id))
            if payload.analyst_notes is not None:
                con.execute("UPDATE matches SET analyst_notes=? WHERE id=?", (payload.analyst_notes,match_id))
            con.execute("UPDATE matches SET updated_at=datetime('now') WHERE id=?", (match_id,))
            updated=dict(con.execute("SELECT * FROM matches WHERE id=?", (match_id,)).fetchone())
        return updated

    @router.get("/health")
    def health():
        with connection() as con:
            counts={table:con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
                    for table in ("sessions","scenes","ais_records","detections","matches")}
        return {"status":"ok","module":"historical_sar_ais","storage":"sqlite","counts":counts,
                "detector":"experimental_cfar","trained_sar_model_available":False}

    return router
