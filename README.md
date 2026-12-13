# STARFORGE — Maritime Evidence Intelligence

STARFORGE is a maritime evidence-intelligence platform combining a **React / TypeScript / Vite / Three.js** workspace, a **FastAPI** backend, **SQLite** persistence, deterministic AIS/SAR analysis, spatial-temporal evidence correlation, and an optional citation-bound LLM copilot. It is designed for analyst decision support: detections are candidates, correlations are evidence of consistency, and consequential decisions remain with human reviewers.

## Architecture Overview

- `frontend/`: React + TypeScript + Vite + Three.js analyst workspace, including AIS monitoring, SAR analysis, correlation, Intelligence, and the Model 3 quality/annotation lab.
- `src/backend/app.py`: FastAPI application factory, SQLite initialization, CORS, rate limiting, and service lifecycle.
- `src/backend/sar_detector.py` and `sar_module/imaging.py`: Deterministic local-background CFAR-like bright-target candidate extraction for uploaded SAR rasters.
- `src/backend/sar_routes.py`: Validated SAR uploads, previews, candidate results, scene-quality assessment, and persisted analysis history.
- `src/backend/correlation_service.py`, `fusion_routes.py`, and `mpa.py`: Spatial-temporal SAR/AIS matching, deterministic AIS-rule context, MPA checks, review alerts, and reports.
- `src/intelligence/`: Independent deterministic SAR, AIS-rule, and fusion engines plus the optional evidence-grounded LLM copilot.
- `src/backend/sar_quality_*` and `src/ml/sar_quality.py`: Model 3's non-identifying scene-quality feature contract, assessment service, SQLite review queue, and SAFE annotation workflow.
- `src/ml/train_sar_quality.py`: Group-separated XGBoost training and promotion gates using independently reviewed scene labels.
- `src/backend/repository.py` and `sqlite_repository.py`: Repository abstraction and SQLite persistence for maritime observations and analyst reviews.
- `src/sar_ml/` and legacy files under `models/`: Archived YOLO/behavioral experiments retained for reference; they are not loaded by the current runtime.
- `requirements-legacy-yolo.txt`: Optional dependencies for reproducing the archived YOLO experiments; not needed to run STARFORGE.
- `src/main.py`: FastAPI ASGI entry point (`uvicorn src.main:app`).
- `research/historical-optical/`: Frozen historical optical benchmark verification assets.

## Model Scope & Data Integrity

- **Current AIS analysis is deterministic.** Track-level rules produce explainable signals such as reporting gaps, speed/course inconsistencies, route deviations, and geofence context. Historical behavioral ML predictions are archived, not used to generate current decisions.
- **Current uploaded-image SAR analysis is deterministic.** Adaptive local-background CFAR proposes bright targets. Its relative score is not a calibrated probability, and a bright-target candidate is not a confirmed vessel.
- **Model 3 is a scene-quality model only.** It assesses non-identifying raster-quality and processing metadata; it does not identify ships, infer threats, or use AIS/vessel identity/location fields.
- **Model 3 fallback is explicit.** Until an XGBoost checkpoint passes the held-out promotion gates, the service uses conservative deterministic rules and requires human review.
- **Training requires independently reviewed labels.** The SAFE annotation lab records provenance and reviewer decisions, exports versioned datasets, and keeps group-separated train/calibration/test splits. Synthetic examples are useful for software tests but are not substitutes for real labelled Sentinel-1 scenes.
- Seeded/demo vessels are explicitly labeled `synthetic: true` and `mode: "demo"`; they are never presented as live vessel traffic.
- Legacy behavioral and YOLO artifacts remain archived for reproducibility but are not loaded by the current runtime. The legacy prediction endpoints return HTTP `410 Gone`; historical records remain available as archived evidence.

## Deterministic Intelligence Stack

`src/intelligence/` provides inspectable signal processing and rules, plus one optional central reasoning layer. Legacy model artifacts remain on disk for audit and reproducibility, but the current API does not load them. The legacy prediction endpoints are retired; the deterministic engines do not depend on those artifacts.

- **SAR engines**: uploaded scenes use adaptive local-background CFAR in `src/backend/sar_module/imaging.py`; the evidence pipeline in `src/intelligence/sar/` uses deterministic CFAR, sea/land context, connected components, geometry, and signal evidence. Neither path loads a trained vessel detector.
- **AIS rule engine** (`src/intelligence/ais_rules.py`): speed/course consistency, route deviation, loitering, reporting gaps, geofence and protected-area checks, per-vessel robust thresholds, and explainable alerts with alternative explanations.
- **Fusion engine** (`src/intelligence/fusion.py`): space/time gating, uncertainty growth, trajectory-axis consistency, protected-area context and evidence ranking. Results are `matched`, `unmatched` or `ambiguous`. An unmatched AIS track is not by itself an alert.
- **Reasoning layer** (`src/intelligence/llm/`): one optional OpenAI-compatible LLM that may only interpret existing evidence, must cite evidence IDs, and falls back to a deterministic rules briefing when unconfigured or when citations fail validation. It cannot create coordinates or detections.

Evidence scores are weighted heuristic scores from fixed factor weights. They are **not calibrated probabilities** and must not be presented as such. All outputs are decision support for a human reviewer, not proof of wrongdoing.

### Reasoning-layer configuration

Set these to enable the LLM path; leave them unset to run rules-only. The backend loads `.env` from the app directory at startup, and real shell environment variables take precedence over the file:

```bash
STARFORGE_LLM_BASE_URL=https://your-provider.example/v1
STARFORGE_LLM_API_KEY=...
STARFORGE_LLM_MODEL=...
STARFORGE_LLM_TIMEOUT_SECONDS=45   # optional
STARFORGE_LLM_TEMPERATURE=0.1      # optional
```

A restart is required after changing these values. Check `GET /api/intelligence/capabilities`; its `llm` block shows `configured`, `mode`, and `last_error` when a call fell back to rules.

## Running Locally

### 1. Backend (FastAPI + SQLite)

```bash
python -m venv .venv
# Activate the environment for your shell, then:
pip install -r requirements.txt
uvicorn src.main:app --host 127.0.0.1 --port 8000 --reload
```

Use Python 3.11 or newer. The default runtime does not install PyTorch or Ultralytics; the optional `requirements-legacy-yolo.txt` is only for reproducing archived YOLO experiments. Model 3's XGBoost training dependencies remain in the main requirements file.

Verify backend health in another terminal:

```bash
curl http://127.0.0.1:8000/api/health
curl http://127.0.0.1:8000/api/status
```

### 2. Frontend (React + Vite)

```bash
cd frontend
npm install
VITE_MARITIME_API_URL=http://127.0.0.1:8000 npm run dev
```

Open the Vite URL printed in the terminal (typically `http://localhost:5173`). With `VITE_MARITIME_API_URL` set, the app connects to the backend API automatically; you can also switch feeds (`Backend API`, `Live AIS`, or `Demo`) in **Settings**. Set `VITE_SAR_API_URL` when the SAR backend runs on a different origin. In local development the app probes `http://127.0.0.1:8000/api/health` and selects the SAR API when the deterministic detector is ready.

## Key API Endpoints

- `GET /api/health` — Runtime readiness, deterministic detector state, Model 3 readiness, database backend, and record counts.
- `GET /api/status` — `FeedStatus` contract consumed by `ApiMaritimeAdapter`.
- `GET /api/vessels` — `MaritimeSnapshot` (`vessels`, archived predictions, reviews, tracks, and attribution).
- `POST /api/predict` and `POST /api/vessels/{vessel_id}/score` — Retired; return HTTP `410 Gone`.
- `GET /api/predictions` and `GET /api/model/metrics` — Read-only archived legacy prediction history and metadata.
- `GET /api/reviews` & `PATCH /api/reviews/{review_id}` — Retrieves and persists analyst review decisions and notes.

SAR, AIS archive, correlation, and MPA endpoints:

- `POST /api/sar/analyze` — Validates and stores an uploaded scene, runs deterministic CFAR-like bright-target candidate extraction, assesses scene quality, and persists evidence. Candidate scores are not probabilities.
- `GET /api/sar/analyses` and `GET /api/sar/analyses/{analysis_id}/preview` — Lists stored SAR analyses and serves their preview images.
- `GET /api/sar/metrics` — Reports detector readiness and Model 3 quality-engine status.
- `POST /api/ais/datasets/preview` & `POST /api/ais/datasets/import` — Validates and imports AIS CSV archives.
- `POST /api/fusion/correlations` and `GET /api/fusion/correlations` — Runs and lists spatial-temporal SAR/AIS correlations with deterministic AIS-rule context and MPA proximity.
- `GET /api/fusion/mpa/boundaries` — Returns the configured MPA boundary catalogue.

Model 3 scene-quality assessment and annotation endpoints (prefix `/api/model3/sar-quality`):

- `GET /status`, `POST /assess`, `GET /assessments/{assessment_id}`, `GET /reviews`, and `PATCH /reviews/{review_id}` — Scene-quality status, non-identifying assessment, and independent human-review queue.
- `POST /scenes`, `GET /scenes`, `GET /scenes/{scene_id}`, and `GET /scenes/{scene_id}/preview` — Ingest and inspect Sentinel-1 SAFE products.
- `POST /scenes/{scene_id}/annotations` and `POST /annotations/{annotation_id}/approve` — Create and approve scene-level labels with provenance.
- `GET /dataset/versions`, `POST /dataset/export`, `GET /dataset/versions/{version}/download`, and `POST /dataset/versions/{version}/train` — Export versioned reviewed labels and run group-separated training/promotion checks.

Deterministic intelligence endpoints (prefix `/api/intelligence`):

- `GET /api/intelligence/capabilities` — Engine inventory, LLM mode and the evidence-score caveat.
- `POST /api/intelligence/sar/detect` — Runs CFAR detection. Omit `image_base64` to analyse the built-in synthetic scene; supplies the demo scene's candidates for correlation.
- `POST /api/intelligence/ais/analyse` — Runs the AIS rule engine over supplied tracks and geofences.
- `POST /api/intelligence/fusion/correlate` — Correlates SAR candidates with AIS tracks.
- `GET /api/intelligence/demo` — Full synthetic SAR → AIS → fusion → reasoning run with a markdown report.
- `GET /api/intelligence/case/{vessel_id}` — Builds a case from a persisted vessel, its stored track and analyst reviews.
- `POST /api/intelligence/ask` — Answers a question with citations, using a supplied case, a persisted vessel or the demo case.
- `POST /api/intelligence/report` — Returns the cited answer and a downloadable markdown report.

## Running Tests

Backend, deterministic-engine, Model 3, and training-pipeline tests:

```bash
.venv/bin/pytest -v
```

Frontend unit, integration, typecheck, and build checks:

```bash
cd frontend
npm test
npm run typecheck
npm run build
```
