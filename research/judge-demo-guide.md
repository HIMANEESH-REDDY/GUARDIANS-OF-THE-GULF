# STARFORGE: three-minute historical research demonstration

## Start
From the repository's frontend directory, run npm.cmd run build, then npm.cmd run preview -- --host 127.0.0.1 --port 4173.
Open http://127.0.0.1:4173/?feed=demo&view=presentation.
Alternatively use Judge demo from the Evidence Fusion workspace.
The bundled presentation and report do not need external network access. Opening external official source links does require connectivity.

## Speaking guide (180 seconds)
| Time | Presenter action and explanation |
| --- | --- |
| 0:00-0:20 | Introduce the problem: separate historical documents may repeat findings or disagree. STARFORGE preserves provenance and distinguishes environmental observations from documented legal outcomes. |
| 0:20-1:10 | Advance to Cosco Busan. Expand an evidence record and point out the criminal penalty, civil settlement, distinct declared origins, and the three of five captured original source snapshots. Alternate publications are not substitutes for missing originals. |
| 1:10-1:50 | Advance to the Margara case. Contrast the documented coral damage and restoration with the contradicted oil-spill proposition. Explain that absence of a criminal judgment in the archive establishes neither guilt nor innocence. |
| 1:50-2:20 | Advance to the synthetic contradiction. Explicitly identify it as invented for demonstration; show why disagreement remains visible rather than being silently resolved. |
| 2:20-3:00 | Advance to the historical review report. Select Print / Save as PDF; the printable view expands all 13 historical records plus the separately labeled three-record synthetic example. Conclude that source-linked explanations are reproducible and that this is historical document review, not a validated classifier. |

## Questions judges may ask
- Does it decide whether a vessel is currently committing a crime? No. This workflow consolidates historical document claims and does not infer current activity or make legal determinations.
- What is the accuracy? Software tests verify behavior on the supplied record fixtures and synthetic stance combinations. Independent classification accuracy has not been measured.
- What if multiple publications describe one finding? Repeated declared origins are grouped; independence is not independently verified.
- What if an original source is unavailable? The missing status remains visible. Alternate official publications and captured-byte hashes are separate.
- Is this an LLM? The explanations are deterministic and tied to supplied records, not generated legal verdicts.

## Reproducible checks
From the repository root after building, run python scripts/check_judge_presentation_browser.py.
The script blocks all external requests and verifies the full navigation, evidence display, print control, generated PDF bytes, restart, mobile width, and return navigation. Automated execution time is not human presentation time. Rehearse aloud with the team before judging.
