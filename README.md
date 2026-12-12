# STARFORGE | Guardians of the Gulf

**Maritime evidence intelligence and applied computer vision**

STARFORGE is a civilian maritime research prototype that brings historical case records, source provenance and archived satellite-image research into one interactive workspace. Its objective is to make fragmented information easier to examine, compare and communicate without presenting uncertain evidence as established fact.

## The problem

Maritime incidents often leave behind records across multiple agencies, reports and archives. Different accounts can overlap, conflict or omit important context. STARFORGE explores how a unified interface can improve the transparency and traceability of historical research.

## Platform capabilities

| Workspace | Purpose |
| --- | --- |
| Evidence Fusion | Consolidates historical records into claim groups, exposes disagreements and preserves source references. |
| Case Explorer | Searches and filters records, links explanations to supporting evidence, and distinguishes documented outcomes from unresolved claims. |
| Historical Benchmark | Presents recorded optical image classification metrics, a confusion matrix and evaluation limitations. |
| Research Lab | Provides local dataset inventory, an educational CPU-based training workflow and experiment analytics. |
| Reporting | Exports structured evidence reviews and generates a printable historical case briefing. |

Curated historical cases, user-supplied records and synthetic examples are explicitly distinguished throughout the evidence workflow.

## Architecture

| Layer | Technology and responsibility |
| --- | --- |
| Interface | React 19, TypeScript and Vite; interactive workspaces and reporting. |
| Evidence processing | Typed archive parsing, deterministic claim consolidation, search and provenance-aware explanations. |
| Local research service | Python, FastAPI and PyTorch; bounded dataset processing and educational model experiments. |
| Verification | Vitest, Python tests, Playwright browser checks and archived source integrity manifests. |

The historical evidence interface supports offline review. The research service runs locally; educational training outputs are not connected to the maritime map.

## Recorded research results

A separate archived optical image-chip experiment evaluated a MobileNetV3-based classifier on 804 held-out 80 x 80 images, following training on 3,196 images.

| Metric | Recorded result |
| --- | ---: |
| Accuracy | 99.88% (803/804) |
| Precision | 100.00% |
| Recall | 99.53% |
| F1 score | 99.77% |
| False-positive rate | 0.00% |
| Median CPU inference latency | 3.81 ms |

Independent replay of the supplied checkpoint and TorchScript export reproduced all 804 reported predictions. These results apply only to the supplied archived dataset and evaluated hardware. External generalization, score calibration and geographic independence remain unverified. One incorrect prediction escaped abstention.

[Benchmark evidence and limitations](research/historical-optical/README.md) · [Recorded verification](research/historical-optical/verification.json)

## Design principles

- **Traceability:** retain source references and distinguish original snapshots from alternative publications.
- **Explainability:** show the documented basis for conclusions and unresolved disagreements.
- **Research integrity:** separate measured results from synthetic examples and unverified claims.
- **Responsible use:** support civilian historical research, not live surveillance, AIS-status inference or automated determinations of wrongdoing.

## Project status

STARFORGE is a research and hackathon prototype. Independent expert review, external model validation and complete original-source coverage remain open. Snapshot hashes establish byte integrity, not source authenticity. Raw imagery and original model binaries are not distributed in this repository.

## License

Released under the [Apache License 2.0](LICENSE). Third-party datasets and source materials remain subject to their respective terms.
