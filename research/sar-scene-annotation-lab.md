# Sentinel-1 SAR Scene Annotation Lab

## Purpose

The lab is a separate Model 3 data-governance workflow. It ingests genuine Sentinel-1 SAFE products, presents their original quick-look with extracted product metadata, records independent human scene-quality decisions, and snapshots only independently approved labels into versioned CSV datasets.

It does not detect vessels, associate SAR with AIS, infer vessel behavior, or change Models 1 and 2.

## Supported input

Upload the original Sentinel-1 SAFE product as a ZIP archive. The backend validates:

- Exactly one `manifest.safe` XML file.
- A Sentinel-1 mission identifier in the manifest or product identifier.
- A supported Sentinel-1 product type (GRD, SLC or OCN).
- At least one `measurement/*.tif[f]` member that can be opened as a TIFF.
- At least one `annotation/*.xml` member.
- A SAFE quick-look image under `preview/`, or a small measurement TIFF from which a preview can be generated.

The original ZIP is stored using a generated opaque filename. No ZIP member is extracted to a user-controlled path. The archive is checked for path traversal, symbolic links, encryption, excessive entry count, expansion size and suspicious compression ratios. The upload limit defaults to 512 MiB and the total expanded archive limit is 2 GiB.

The ingestion process stores the original archive SHA-256, a product-group digest, source member references, acquisition metadata, product type, instrument mode, polarizations, dimensions, pixel spacing and a median incidence angle when available. Unknown fields remain null. The rendered quick-look is for visual inspection only and is never treated as calibrated pixel data.

## Annotation and approval

An analyst creates an immutable annotation revision with:

- Decision: `usable`, `unusable` or `needs_more_data`.
- Non-identifying analyst handle (do not enter email addresses).
- Optional pass/fail/unknown quality criteria.
- At least one evidence reference that must match a file in the uploaded SAFE archive.
- Reviewer rationale and UTC timestamp.

A second analyst with a different handle must approve the annotation. For multi-user deployments, configure `OCEANSENTINEL_SAR_QUALITY_REVIEWER_KEYS` as semicolon-separated `handle=token` pairs; each token must be at least 32 characters and is checked with constant-time comparison. When keys are configured, both annotation and approval requests require the matching analyst-specific bearer token. Without configured keys, the app explicitly reports local-development mode: different handles are only a workflow check and do not authenticate identity. A later revision supersedes the prior decision for training export; an older approved revision is not used if a newer revision is awaiting approval. `needs_more_data` labels are retained in the audit trail but excluded from binary training.

## Versioned dataset export and Model 3

A dataset snapshot includes only the latest independently approved `usable` and `unusable` labels. It contains the exact Model 3 feature schema, a SHA-256 acquisition-group digest, and a binary label (usable=1, unusable=0). Duplicate products with the same group digest are deduplicated. Conflicting labels within a group are quarantined rather than silently resolved.

Each export is immutable and records its own SHA-256, row count, class counts, acquisition-group count and training-readiness result. A snapshot can be downloaded even when it is too small to train, but the UI clearly marks training as blocked. Training requires at least 30 approved rows, at least 15 distinct acquisition groups, both labels, and valid group-disjoint train/calibration/test partitions. The trainer performs the final independent validation and held-out promotion checks.

The explicit Train Model 3 action uses the selected approved dataset version. It does not train automatically on upload or review, and it does not create a checkpoint unless the held-out model gates pass.

## API

- `POST /api/model3/sar-quality/scenes` — upload and validate a Sentinel-1 SAFE ZIP.
- `GET /api/model3/sar-quality/scenes` — list ingested scenes and latest annotation state.
- `GET /api/model3/sar-quality/scenes/{scene_id}` — scene metadata and annotation history.
- `GET /api/model3/sar-quality/scenes/{scene_id}/preview` — SAFE quick-look PNG.
- `POST /api/model3/sar-quality/scenes/{scene_id}/annotations` — create an annotation revision.
- `POST /api/model3/sar-quality/annotations/{annotation_id}/approve` — independent approval.
- `GET /api/model3/sar-quality/dataset/versions` — immutable dataset version history.
- `POST /api/model3/sar-quality/dataset/export` — create a snapshot from approved labels only.
- `GET /api/model3/sar-quality/dataset/versions/{version}/download` — download CSV.
- `POST /api/model3/sar-quality/dataset/versions/{version}/train` — train Model 3 when the snapshot passes readiness gates.

## Storage

SQLite tables are separate from vessel observations and AIS/SAR correlation records:

- `sar_quality_scenes`
- `sar_quality_annotations`
- `sar_quality_dataset_versions`

Runtime data defaults to `data/sar_workspace/` and is ignored by Git. The SAFE ZIPs, quick-look previews and dataset exports must not be committed to the repository.

## Verification

The automated API tests create a small in-memory SAFE-shaped fixture to exercise manifest parsing, TIFF validation, preview generation, annotation revisions, independent approval, dataset export and training gates. This fixture is synthetic test data only; it is not a real Sentinel-1 acquisition and must never be promoted as a production training label.

A real SAFE product still needs to be uploaded and reviewed in the UI before any real dataset rows can exist. SAFE metadata extraction does not independently establish geolocation accuracy, radiometric quality, SNR, speckle or calibration status; analysts must use the source evidence and leave unavailable measurements unknown.
