# Local research workspace

The React build and FastAPI training service share one loopback origin:
http://127.0.0.1:4176/?view=datasets

On Windows, use Node.js 22 and Python 3.11. Create an isolated Python environment, activate it, install the dependencies listed in research_lab/requirements.txt, then run scripts/START-RESEARCH-LAB.bat from the repository root. The launcher checks dependencies, builds the frontend and starts the local service. The versions listed are those observed on the development machine; fresh-environment package installation has not been independently verified.

## Workflow

- Dataset Lab is the browser-only educational baseline.
- Universal folder intake performs read-only file inventory, bounded header checks and chunked SHA-256 checks. It does not automatically train, infer labels or interpret array payloads.
- PyTorch Lab trains a compact CPU CNN using the supported benign classroom/environmental classes. Image data are sent to the local service only, not an external provider.
- Completed PyTorch experiments persist in a separate local SQLite database (data/research_experiments.sqlite3), retaining up to 20 runs. Reports contain aggregate metrics, loss and class counts only; no source images or model weights. History and JSON exports use SQLite; previous browser reports remain separately exportable. Set STARFORGE_RESEARCH_DB to an isolated database path for tests. Dataset Lab and intake full reports remain browser-side. Users may explicitly save numeric summaries in the local SQLite archive; earlier browser experiment summaries may be imported without deleting the originals. Summaries are not verified backend runs.

All research views are served by the same local Python process. The training endpoints require the loopback host and same-origin POST requests. Do not expose this service on a public interface. The pre-existing maritime dashboard is separate; no training results are fed into its live map.

## Verification

In frontend, run npm ci, npm run typecheck, npm test and npm run build. With the local service running, run python -m unittest research_lab.test_service -v from the root. On Windows with Edge and Node 22, run node scripts/check-torch-lab.mjs and node scripts/check-torch-cancel.mjs from frontend. These are educational synthetic-fixture tests, not real-world generalization evidence.

No raw datasets, credentials, model checkpoints or screenshots belong in the repository. The historical review is an aggregate integrity snapshot, not a verified benchmark or source of class labels.
