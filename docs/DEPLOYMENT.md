# Deployment

STARFORGE version: **0.4.0** (`VERSION`).

The repository ships four deployment pieces:

- `Dockerfile.backend` — Python 3.13, non-root, FastAPI via `uvicorn src.main:app`, health check on `/api/health`.
- `Dockerfile.frontend` — Node 22 build stage, nginx runtime, SPA fallback and `/api` proxy.
- `docker-compose.yml` — backend + frontend, named `data` volume, read-only `models` bind mount.
- `deploy/nginx.conf` — static serving, SPA fallback, `/api/` reverse proxy to `backend:8000`.

Run every command below from the repository root unless noted.

## Prerequisites

- Local run: Python 3.13, Node 22.
- Containers: Docker Engine or Docker Desktop with Compose v2 (`docker compose version`).
- The `models/` artifacts are optional for startup but required for full model-backed readiness. Keep the directory in place; Compose mounts it read-only.

## Local run (no Docker)

### Backend

Windows PowerShell:

```powershell
python -m venv .venv313
.\.venv313\Scripts\python.exe -m pip install --upgrade pip
.\.venv313\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
.\.venv313\Scripts\python.exe -m uvicorn src.main:app --host 127.0.0.1 --port 8000 --reload
```

Linux/macOS:

```bash
python3.13 -m venv .venv313
.venv313/bin/python -m pip install --upgrade pip
.venv313/bin/python -m pip install -r requirements.txt
cp .env.example .env
.venv313/bin/python -m uvicorn src.main:app --host 127.0.0.1 --port 8000 --reload
```

The backend loads `.env` from the repository root. Real environment variables take precedence over `.env`. Never commit `.env`; it is excluded from git and from Docker build contexts.

Check readiness:

```powershell
curl.exe http://127.0.0.1:8000/api/health
curl.exe http://127.0.0.1:8000/api/status
```

### Frontend

The frontend reads `VITE_MARITIME_API_URL`, not `VITE_API_BASE_URL`. The Docker build arg `VITE_API_BASE_URL` is mapped to it.

```powershell
cd frontend
cmd /c "npm ci"
$env:VITE_MARITIME_API_URL = "http://127.0.0.1:8000"
cmd /c "npm run dev"
```

```bash
cd frontend
npm ci
VITE_MARITIME_API_URL=http://127.0.0.1:8000 npm run dev
```

Open `http://localhost:5173`. Set `VITE_SAR_API_URL` only when the SAR API runs on a different origin; it defaults to `VITE_MARITIME_API_URL`.

Production-style local build:

```powershell
cd frontend
$env:VITE_MARITIME_API_URL = "http://127.0.0.1:8000"
cmd /c "npm run build"
cmd /c "npm run preview"
```

Vite embeds `VITE_*` values at build time. Changing the API URL requires a rebuild, not just a restart.

## Docker Compose

Build and start:

```powershell
docker compose build
docker compose up -d
docker compose ps
```

Open `http://localhost:8080`. The frontend is built with `VITE_API_BASE_URL=/`, so browser requests go to `http://localhost:8080/api/...` and nginx proxies them to `backend:8000`.

Default ports:

- Frontend: `0.0.0.0:8080` → nginx:80.
- Backend: `127.0.0.1:8000` → uvicorn:8000. The backend is bound to loopback by default; the frontend reaches it over the Compose network.
- To expose the backend on all interfaces for debugging: `$env:BACKEND_BIND_ADDRESS = "0.0.0.0"` before `docker compose up`. Do not do this on an untrusted network without an authenticating proxy.

Health checks:

```powershell
docker compose ps
curl.exe http://127.0.0.1:8000/api/health
curl.exe http://127.0.0.1:8080/healthz
curl.exe http://127.0.0.1:8080/api/health
docker compose logs -f backend
docker compose logs -f frontend
```

Both services declare health checks:

- backend: Python `urllib` GET `/api/health` every 30 s, 45 s start period.
- frontend: `wget` GET `/healthz` every 30 s, 10 s start period.

The frontend starts only after the backend reports healthy (`depends_on: condition: service_healthy`).

Stop and remove containers:

```powershell
docker compose down
```

Remove containers **and the database/uploads volume**:

```powershell
docker compose down -v
```

`down -v` deletes `starforge_data`. Back it up first if the data matters.

Rebuild only the frontend after changing build args, for example:

```powershell
docker compose build --no-cache frontend
docker compose up -d frontend
```

Validate the Compose file without printing secrets:

```powershell
docker compose config --quiet
```

Do not run bare `docker compose config` on a host whose `.env` contains API keys; Compose prints interpolated values.

### Standalone image builds

```powershell
docker build -f Dockerfile.backend -t starforge-backend:0.4.0 .
docker build -f Dockerfile.frontend --build-arg VITE_API_BASE_URL=/ -t starforge-frontend:0.4.0 .
```

For a frontend that calls a different API origin:

```powershell
docker build -f Dockerfile.frontend `
  --build-arg VITE_API_BASE_URL=https://api.example.com `
  -t starforge-frontend:0.4.0 .
```

Then add `https://frontend.example.com` to the backend CORS origins and rebuild the frontend.

## Configuration

Compose reads the root `.env` file for `${...}` interpolation. The backend image does not contain `.env`; values are supplied as container environment variables. Shell environment variables override `.env`.

### Backend variables

| Variable | Compose default | Purpose |
| --- | --- | --- |
| `OCEANSENTINEL_DB_BACKEND` | `sqlite` | Only SQLite is implemented. |
| `OCEANSENTINEL_SQLITE_PATH` | `/app/data/oceansentinel.db` | Database file on the data volume. |
| `OCEANSENTINEL_UPLOADS_DIR` | `/app/data/uploads` | AIS/SAR and MPA upload storage. |
| `OCEANSENTINEL_CORS_ORIGINS` | via `STARFORGE_DOCKER_CORS_ORIGINS` | Comma-separated allowed browser origins. |
| `STARFORGE_DOCKER_CORS_ORIGINS` | `http://localhost:8080,http://127.0.0.1:8080,http://localhost:5173,http://127.0.0.1:5173` | Compose-only interpolation name, avoids clashing with a local `.env` CORS setting. |
| `OCEANSENTINEL_SEED_ON_STARTUP` | `true` | Seeds synthetic demo records when the database is empty. |
| `OCEANSENTINEL_SAR_QUALITY_MAX_UPLOAD_BYTES` | `536870912` | 512 MB SAFE workspace upload limit. |
| `OCEANSENTINEL_SAR_QUALITY_REVIEWER_KEYS` | empty | `handle=token;handle=token` bearer keys for annotation create/approve. Empty means no auth on those routes. |
| `STARFORGE_LLM_BASE_URL` | empty | OpenAI-compatible base URL, for example `https://api.openai.com/v1`. |
| `STARFORGE_LLM_API_KEY` | empty | Provider key. Empty with no base URL/model means deterministic rules only. |
| `STARFORGE_LLM_MODEL` | empty | Chat model name. |
| `STARFORGE_LLM_TIMEOUT_SECONDS` | `45` | Provider request timeout. |
| `STARFORGE_LLM_TEMPERATURE` | `0.1` | Provider sampling temperature. |

Model paths are fixed under `/app/models` in Compose: `oceansentinel_model.joblib`, `metrics.json`, `sar_ship_yolov8n.pt`, `sar_metrics.json`, `sar_scene_quality_xgb.json`, `sar_scene_quality_metrics.json`. Change them only if you mount models elsewhere.

### Frontend build variables

These are compiled into static files. Rebuild the image after changing them.

| Build arg | Default | Purpose |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `/` | Public build arg, mapped to `VITE_MARITIME_API_URL`. `/` means same-origin through nginx. |
| `VITE_SAR_API_URL` | empty | Separate SAR API origin; falls back to the maritime API URL. |
| `VITE_SATELLITE_TILE_URL` | empty | Optional licensed raster tile template. |
| `VITE_SATELLITE_ATTRIBUTION` | empty | Attribution text required by the tile provider. |

### Host/port variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `STARFORGE_VERSION` | `0.4.0` | Image tag suffix. |
| `FRONTEND_BIND_ADDRESS` | `0.0.0.0` | Frontend publish address. |
| `FRONTEND_PORT` | `8080` | Frontend host port. |
| `BACKEND_BIND_ADDRESS` | `127.0.0.1` | Backend publish address. |
| `BACKEND_PORT` | `8000` | Backend host port. |

## Volumes and persistence

Compose creates one named volume and one read-only bind mount:

- `starforge_data` → `/app/data`: SQLite database, AIS/SAR uploads, SAFE workspace, previews, exports. This is the state that must be backed up.
- `./models` → `/app/models:ro`: model artifacts. The container cannot write to this directory. Updating models is a host-side copy plus a backend restart.

Backup the data volume:

```powershell
docker run --rm -v starforge_data:/data -v "${PWD}:/backup" alpine tar czf /backup/starforge-data-backup.tar.gz -C /data .
```

Restore into an empty volume:

```powershell
docker compose down
docker run --rm -v starforge_data:/data -v "${PWD}:/backup" alpine sh -c "cd /data && tar xzf /backup/starforge-data-backup.tar.gz"
docker compose up -d
```

If a restore leaves files owned by root and the backend reports permission errors, fix ownership inside the volume:

```powershell
docker run --rm -v starforge_data:/data alpine chown -R 10001:10001 /data
```

The backend runs as UID/GID `10001:10001` (`starforge`). On a fresh named volume created by Compose, `/app/data` inherits that ownership from the image. A pre-created empty bind mount on Linux would need the same ownership.

## Production caveats

### SQLite is single-node

The database is a local SQLite file. Run exactly one backend container and one uvicorn worker. Do not scale the backend service horizontally against the same volume, and do not place the SQLite file on NFS/SMB. Multiple writers cause lock errors. The repository abstraction leaves room for a different backend, but only SQLite is implemented today. Vertical scaling and scheduled backups are the practical limits.

### Put TLS and authentication in front

The bundled nginx serves plain HTTP and proxies `/api`. It does not terminate TLS. For any non-local deployment:

1. Put Caddy, Traefik, a cloud load balancer, or another TLS terminator in front of the frontend.
2. Keep `BACKEND_BIND_ADDRESS=127.0.0.1`; do not publish port 8000 to the internet.
3. Raise the proxy request-body limit to at least 512 MB and the read/send timeout to at least 300 s for SAFE uploads.
4. Set `STARFORGE_DOCKER_CORS_ORIGINS` to the exact HTTPS frontend origin(s), not a wildcard.

**Auth is off by default.** All core API routes are unauthenticated. `OCEANSENTINEL_SAR_QUALITY_REVIEWER_KEYS` only protects SAR annotation create/approve routes when set; it is not a general login system. Do not expose STARFORGE directly to the internet. Use an authenticating reverse proxy, VPN, or network allowlist. The API rate limiter is in-memory and per process.

### LLM and Ollama

Leave `STARFORGE_LLM_BASE_URL` and `STARFORGE_LLM_MODEL` empty to run deterministic rules only. The LLM path requires an OpenAI-compatible `/chat/completions` endpoint and supports citation validation with a rules fallback.

- Hosted provider: set `STARFORGE_LLM_BASE_URL=https://api.openai.com/v1`, `STARFORGE_LLM_MODEL`, and `STARFORGE_LLM_API_KEY`. Pass the key through the environment or a secrets manager, never through a `VITE_*` variable and never into an image layer.
- Host Ollama: use `http://host.docker.internal:11434/v1` as the base URL and any non-empty placeholder key if the server requires one. Compose adds `host.docker.internal:host-gateway`, so this also works on Linux. An Ollama service in another Compose project must be on a shared network; `localhost` inside the backend container is the backend container itself.
- `docker inspect` exposes container environment variables to local Docker users. Use Docker secrets or your orchestrator's secret store if that matters.
- A restart is required after changing LLM variables. Check `GET /api/intelligence/capabilities` for `configured`, `mode`, and `last_error`.

### Map tiles and Cesium

The current frontend uses MapLibre. Optional imagery is configured with `VITE_SATELLITE_TILE_URL` and `VITE_SATELLITE_ATTRIBUTION`. These values ship to the browser, so any token embedded in a tile URL or a `VITE_*` value is public. Use a provider-scoped, domain-restricted, revocable token, or proxy tiles server-side.

This build does not use Cesium. If a Cesium layer is added later, do not bake a private Cesium ion token into the frontend; a `VITE_CESIUM_ION_TOKEN` is readable by every visitor. Prefer a scoped public token with allowed origins, or issue short-lived tokens from the backend.

### Models and uploads

Model artifacts are not baked into the image. The service starts without them, but health and model-backed features report reduced readiness. Keep `models/` on durable storage and mount it read-only; replacing a model requires a backend restart.

Uploads are stored on the data volume. The API accepts SAR rasters and Sentinel-1 SAFE archives up to 512 MB. If users can upload untrusted files, add malware scanning and a retention policy outside this repository. Back up the database and uploads together so records and files stay consistent.

### Operations

- Pin base images by digest for reproducible production builds.
- Watch `docker compose logs`; there is no metrics endpoint. `/api/health` is the readiness signal.
- Back up `starforge_data` before upgrades. Startup creates missing tables but does not run a general migration framework.
- Keep `OCEANSENTINEL_SEED_ON_STARTUP=true` only if synthetic demo records are acceptable. Set it to `false` for a clean production database.
- Time is UTC in API payloads; keep the host clock synchronized.

## CI

`.github/workflows/ci.yml` runs on `ubuntu-latest` for pushes, pull requests, and manual dispatches:

- **Backend (Python 3.13):** `pip install -r requirements.txt`, then `pytest -q`. Pip caching uses `requirements.txt`.
- **Frontend (Node 22):** `npm ci`, `npm test`, `npm run typecheck`, `npm run build`. npm caching uses `frontend/package-lock.json`.

CI does not set `OCEANSENTINEL_SEED_ON_STARTUP` or LLM variables. Tests build their own `Settings` with temporary SQLite paths. If you run `pytest` locally with a root `.env` that configures a live LLM, the rules-only reasoning tests can fail because the engine selects the LLM path. Unset `STARFORGE_LLM_*` for that local test run, or rely on CI where `.env` is absent.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `frontend` is unhealthy | `docker compose logs frontend`; nginx config syntax; `/healthz` directly. |
| nginx returns 502 on `/api` | Backend container not healthy or not named `backend` on the Compose network. |
| Browser cannot reach the API | Inspect the built `VITE_MARITIME_API_URL`; rebuild the frontend after changing build args. Same-origin `/` avoids CORS. |
| CORS error on a cross-origin API | Add the exact frontend origin to `STARFORGE_DOCKER_CORS_ORIGINS`. |
| 413 on upload | Increase `client_max_body_size` in `deploy/nginx.conf` and any upstream proxy; keep it above `OCEANSENTINEL_SAR_QUALITY_MAX_UPLOAD_BYTES`. |
| Permission denied under `/app/data` | Volume ownership; fix with the `chown` command above. |
| Models report not ready | Verify the files exist in `./models` and are readable by UID 10001. |
| LLM always falls back to rules | Check `STARFORGE_LLM_BASE_URL`, `STARFORGE_LLM_MODEL`, key, and container-to-provider network access. |
