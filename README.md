# OceanSentinel AI — Guardians of the Gulf

Maritime behavioral intelligence platform integrating the **STARFORGE** React/Vite/Three.js dashboard with a **FastAPI** backend, **SQLite** persistence (via a modular repository interface), and the pre-trained **OceanSentinel AI** behavioral ML pipeline.

## Architecture Overview

- `models/`: Pre-trained `oceansentinel_model.joblib`, `metrics.json`, and `sample_scored.csv` (reused verbatim without retraining).
- `src/ml/`: Feature engineering (`features.py`), inference (`score_vessels()` in `predict.py`), and training reference (`train.py`).
- `src/backend/`:
  - `config.py`: Environment-variable configuration (`.env.example`).
  - `schemas.py`: Pydantic contracts matching `frontend/src/types.ts` (`ApiMaritimeAdapter`) and ML prediction payloads.
  - `repository.py` & `sqlite_repository.py`: Abstract `MaritimeRepository` interface and `SQLiteMaritimeRepository` implementation, allowing future migration to Supabase or Firebase without changing API routes or the frontend.
  - `ml_service.py`: Startup model loader and validated wrapper around `score_vessels()`.
  - `seed.py`: Initial synthetic Gulf / Indian Ocean vessel profiles scored dynamically by the trained ML model on first startup.
  - `routes.py` & `app.py`: FastAPI endpoints and Vite CORS middleware.
- `src/main.py`: FastAPI ASGI entry point (`uvicorn src.main:app`).
- `frontend/`: React + TypeScript + Vite dashboard connected via `VITE_MARITIME_API_URL`.
- `research/historical-optical/`: Frozen historical optical benchmark verification assets.

## Model Scope & Data Integrity

- The ML pipeline evaluates **aggregated AIS behavioral and vessel-registry consistency features** using two complementary models:
  1. **Supervised (`HistGradientBoostingClassifier`)**: Estimates probability of an AIS-disabling anomaly (`> 12h`), evaluated against the tuned `decision_threshold` (`0.9089` in `models/metrics.json`).
  2. **Unsupervised (`IsolationForest`)**: Flags multi-source behavioral outliers (`unsupervised_anomaly_score` and `unsupervised_anomaly_flag`).
- This behavioral model **does not** detect vessels from raw SAR imagery.
- Seeded/demo vessels are explicitly labeled `synthetic: true` and `mode: "demo"` — they are never presented as live vessel traffic.

## Running Locally

### 1. Backend (FastAPI + SQLite + ML)

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

uvicorn src.main:app --host 127.0.0.1 --port 8000 --reload
```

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

Open the Vite URL printed in the terminal (typically `http://localhost:5173`). With `VITE_MARITIME_API_URL` set, the app connects to the backend API automatically; you can also switch feeds (`Backend API`, `Live AIS`, or `Demo`) in **Settings**.

## Key API Endpoints

- `GET /api/health` — Model load status, database backend, and record counts.
- `GET /api/status` — `FeedStatus` contract consumed by `ApiMaritimeAdapter`.
- `GET /api/vessels` — `MaritimeSnapshot` (`vessels`, `reviews`, `tracks`, `latestObservedAt`, `attribution`).
- `POST /api/predict` — Scores one or more vessel behavioral feature records via `score_vessels()` (set `"persist": true` to save to SQLite).
- `POST /api/vessels/{vessel_id}/score` — Re-scores a persisted vessel using its stored behavioral profile.
- `GET /api/predictions` — Lists persisted ML prediction history.
- `GET /api/model/metrics` — Returns model metadata and `models/metrics.json`.
- `GET /api/reviews` & `PATCH /api/reviews/{review_id}` — Retrieves and persists analyst review `status` (`new`, `reviewing`, `dismissed`, `escalated`) and `notes`.

## Running Tests

Backend & ML tests:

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
