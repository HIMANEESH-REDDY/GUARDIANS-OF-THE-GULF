# Historical evidence workspace

Open the historical benchmark from the existing dashboard, then select Evidence fusion, or navigate to `/?feed=demo&view=evidence`. Choose either curated historical archive or use the clearly marked synthetic document example. Imports accept archive JSON and exported review JSON (untrusted review metadata is discarded). Exports preserve source references, declared origins, conflicts and snapshot status.

This is offline historical document consolidation, not a live surveillance or illegal-activity classifier. Source origins are declared; snapshot hashes establish byte integrity only. Two original DOJ source snapshots failed local capture; separately captured official publications do not replace those originals. Independent expert review is deferred for the hackathon MVP and not claimed complete. The original captured bytes remain outside the repository; the manifests are historical capture records, not a fresh verification on each device.

## Verification on Windows

From the frontend directory, run `npm.cmd test` and `npm.cmd run build`. From the repository root with Python, Playwright, and Microsoft Edge installed, run:

- `python scripts/check_historical_browser.py`
- `python scripts/check_evidence_browser.py`
- `python scripts/check_curated_archive_browser.py`
- `python scripts/check_alternate_sources_browser.py`

The browser suites use a loopback static server and block external requests. Source links are checked as references, not as live network availability. The capture scripts use fixed public historical source URLs; archived bytes are stored in the sibling starforge-historical-source-snapshots folder. `python scripts/audit_historical_sources.py --verify` checks the existing original snapshot manifest and reports partial coverage where acquisition failed.
