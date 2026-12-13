# Research workspace release review

Review date: 2026-12-12
Scope: local educational classroom/environmental research, report storage and archived academic evidence presentation. This is not a certification of the maritime monitoring system or an authorization for live use.

## Evidence

The following checks were executed on the development Windows computer during the local review series. They are not all from a single immutable source revision; concurrent working-tree edits were preserved.

| Check | Observed result |
|---|---|
| Frontend automated regression | 208 Vitest + 23 Node tests passed |
| Research backend automated regression | 20 tests passed |
| Browser acceptance | 13 successful checks across two runs; initial navigation selector ambiguity corrected |
| Usability and recovery | 16 successful checks; initial cancellation timing harness corrected |
| Backend restart and report export | 5 checks passed with isolated SQLite storage |
| Production build | TypeScript and Vite passed in prior regression run |
| Fresh cached npm dependency installation | 139 packages installed; npm ci --offline and npm ls exited 0 |
| Python dependency consistency | pip check exited 0 |
| Source whitespace | git diff --check exited 0; LF/CRLF warnings remain |

Do not sum overlapping checks as independent coverage. Browser acceptance exercised real directory selection, synthetic educational inputs, local experiment history and JSON downloads. Fault-injection tests simulated connection and storage failures; cancellation used controlled read latency. Alternate test ports were configured temporarily in test processes/browser responses, leaving the normal running service untouched. No external provider calls were needed.

## Reproducibility record

Reviewed HEAD: e2973f4b10a3cef4845154de71527c1f344d05bc, with additional uncommitted changes. HEAD alone does not identify the tested working tree.

Observed Windows development environment:
- Node 22.23.5; npm 10.9.9; Python 3.11.9
- torch 2.15.0+cpu; Pillow 13.0.0; numpy 2.4.6
- FastAPI 0.165.1; uvicorn 0.55.0
- Playwright 1.65.3; httpx 0.29.0 (test tooling observed, not a complete test dependency lock)

Dependency-file SHA-256:
- frontend/package-lock.json: f01b007dc3b0fd3c952edf98a5eb8ad791bdf68d1969aaa31c9d636f9bb877bd
- research_lab/requirements.txt: 46e1ea3df650ca252565bae929c7f4798da46ad1182be126fb1942fe1794dcf9a

The cached npm installation used a separate temporary directory and did not replace the application's node_modules. Python requirements pin direct dependencies but do not establish a complete transitive lock or a fresh installation result. Avoid running the HTTP integration tests against a personal experiment database.

## Release limitations

- No fresh-machine Python installation, independent clean-machine run or installer certification.
- No fresh frozen-model inference or external dataset validation. Historical metrics are archived, not new results.
- No comprehensive accessibility audit, sustained load test or security certification.
- Existing Vite large-chunk warning and experimental Node/Starlette dependency warnings remain.
- No verification of live data, contributed behavioral model, or any operational maritime capability in this release review.
- The source tree is still changing; repeat scoped acceptance checks against an immutable release snapshot before certification.

Verdict: local educational research workspace checks passed within the tested scope; broader release certification remains open.
