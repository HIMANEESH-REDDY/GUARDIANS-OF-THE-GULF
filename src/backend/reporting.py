"""Combined AIS + SAR + Correlation + MPA + Investigation report generator."""

from __future__ import annotations

import csv
import io
import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from src.backend.correlation_service import get_correlation_run
from src.backend.mpa import MpaCatalogService
from src.backend.repository import MaritimeRepository


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def build_combined_report_payload(
    db_path: Path,
    repo: MaritimeRepository,
    mpa_service: MpaCatalogService,
    *,
    vessel_id: str | None = None,
    sar_analysis_id: str | None = None,
    correlation_run_id: str | None = None,
) -> dict[str, Any]:
    """Compile a reproducible report from persisted AIS, SAR, correlation, MPA, and review records."""
    snapshot = repo.get_snapshot()
    selected_vessel = None
    if vessel_id:
        selected_vessel = next((v for v in snapshot.vessels if v.id == vessel_id), None)

    sar_scene = None
    with sqlite3.connect(db_path, timeout=30.0) as conn:
        conn.row_factory = sqlite3.Row
        if sar_analysis_id:
            row = conn.execute("SELECT * FROM sar_analyses WHERE id = ?", (sar_analysis_id,)).fetchone()
        else:
            row = conn.execute("SELECT * FROM sar_analyses ORDER BY created_at DESC LIMIT 1").fetchone()
        if row:
            sar_scene = {
                "analysis_id": row["id"],
                "filename": row["filename"],
                "file_format": row["file_format"],
                "width": row["width"],
                "height": row["height"],
                "acquisition_timestamp": row["acquisition_timestamp"],
                "region": row["region"],
                "source": row["source"],
                "geographic_bounds": json.loads(row["bounds_json"]) if row["bounds_json"] else None,
                "georeferenced": bool(row["georeferenced"]),
                "status": row["status"],
                "number_of_detections": row["number_of_detections"],
                "detections": json.loads(row["detections_json"]),
                "model_info": json.loads(row["model_info_json"]),
                "preview_image_url": f"/api/sar/analyses/{row['id']}/preview",
                "created_at": row["created_at"],
            }

        corr = None
        if correlation_run_id:
            corr = get_correlation_run(db_path, correlation_run_id)
        elif sar_scene:
            latest_c = conn.execute(
                "SELECT id FROM sar_correlations WHERE sar_analysis_id = ? ORDER BY created_at DESC LIMIT 1",
                (sar_scene["analysis_id"],),
            ).fetchone()
            if latest_c:
                corr = get_correlation_run(db_path, latest_c["id"])

    related_reviews = [
        r.model_dump()
        for r in snapshot.reviews
        if (vessel_id and r.vesselId == vessel_id)
        or (sar_scene and r.sarAnalysisId == sar_scene["analysis_id"])
        or (correlation_run_id and r.correlationRunId == correlation_run_id)
    ]
    if not related_reviews:
        related_reviews = [r.model_dump() for r in snapshot.reviews[:20]]

    mpa_meta = mpa_service.get_boundaries_payload().get("metadata", {})
    mpa_findings: list[dict[str, Any]] = []
    if selected_vessel:
        mpa_findings.append(
            {
                "subject_type": "ais_vessel",
                "subject_id": selected_vessel.id,
                "name": selected_vessel.name or selected_vessel.id,
                **mpa_service.check_point(selected_vessel.latitude, selected_vessel.longitude),
            }
        )
    if sar_scene:
        for det in sar_scene["detections"]:
            if det.get("latitude") is not None and det.get("longitude") is not None:
                mpa_findings.append(
                    {
                        "subject_type": "sar_detection",
                        "subject_id": det["id"],
                        "name": f"{sar_scene['analysis_id']}::{det['id']}",
                        **mpa_service.check_point(det["latitude"], det["longitude"]),
                    }
                )

    report_id = f"OS-RPT-{uuid.uuid4().hex[:10].upper()}"
    return {
        "report_id": report_id,
        "generated_at": _utc_now_iso(),
        "platform": "OceanSentinel AI — Historical SAR + AIS Maritime Intelligence",
        "ais_summary": {
            "total_persisted_vessels": len(snapshot.vessels),
            "selected_vessel": selected_vessel.model_dump() if selected_vessel else None,
        },
        "sar_analysis": sar_scene,
        "correlation_run": corr,
        "mpa_context": {
            "boundary_metadata": mpa_meta,
            "findings": mpa_findings,
        },
        "alerts_and_reviews": related_reviews,
        "limitations_and_disclaimers": [
            "Unmatched SAR detections are Potential AIS-Dark contacts for analyst review — never confirmed proof of illegal fishing or wrongdoing.",
            "AIS behavioral ML risk scores reflect historical transponder/registry patterns and do not independently prove intentional AIS disabling.",
            "SAR scenes represent uploaded archival imagery snapshots, not continuous live satellite surveillance.",
            "Presence inside or near a Marine Protected Area provides conservation context only and requires regulatory verification.",
        ],
    }


def render_report_text(report: dict[str, Any]) -> str:
    lines: list[str] = [
        "OCEANSENTINEL AI — COMBINED MARITIME INTELLIGENCE INVESTIGATION REPORT",
        "========================================================================",
        f"Report ID:       {report['report_id']}",
        f"Generated At:    {report['generated_at']}",
        "",
    ]

    ais = report.get("ais_summary", {})
    sel = ais.get("selected_vessel")
    lines.append("1. AIS VESSEL & BEHAVIORAL ML FINDINGS")
    lines.append("--------------------------------------")
    lines.append(f"Total persisted AIS vessels in database: {ais.get('total_persisted_vessels', 0)}")
    if sel:
        lines.append(f"Selected Vessel: {sel.get('name') or sel.get('id')} (ID: {sel.get('id')}, MMSI: {sel.get('mmsi') or 'N/A'})")
        lines.append(f"Position: {sel.get('latitude')}, {sel.get('longitude')} | Observed: {sel.get('observedAt')}")
        lines.append(f"Category: {sel.get('category')} | Flag: {sel.get('flag') or 'N/A'} | Synthetic: {sel.get('synthetic')}")
        ml = sel.get("mlPrediction")
        if ml:
            lines.append(
                f"Behavioral ML: Status={ml['observationStatus']}, DisablingRisk={ml['disablingRiskProb']:.1%} "
                f"(threshold {ml['decisionThreshold']:.1%}), UnsupervisedAnomaly={ml['unsupervisedAnomalyFlag']} "
                f"(score {ml['unsupervisedAnomalyScore']:.4f}), Confidence={ml['confidence']}"
            )
    else:
        lines.append("No specific AIS vessel selected for this report.")
    lines.append("")

    sar = report.get("sar_analysis")
    lines.append("2. SAR SCENE & YOLOv8 DETECTION SUMMARY")
    lines.append("---------------------------------------")
    if sar:
        lines.append(f"Analysis ID: {sar['analysis_id']} | File: {sar['filename']} ({sar['file_format']}, {sar['width']}x{sar['height']} px)")
        lines.append(f"Acquisition Time: {sar.get('acquisition_timestamp') or 'Not supplied (missing)'}")
        lines.append(f"Region / Source:  {sar.get('region') or 'Unspecified'} / {sar.get('source') or 'Unspecified'}")
        lines.append(f"Georeferenced:    {sar.get('georeferenced')} | Bounds: {sar.get('geographic_bounds') or 'Unavailable'}")
        lines.append(f"Preview URL:      {sar.get('preview_image_url')}")
        lines.append(f"Detection Count:  {sar['number_of_detections']}")
        for d in sar.get("detections", []):
            lines.append(
                f"  - {d['id']} | conf={d['confidence']:.2%} | bbox={d['bbox']} | "
                f"lat={d.get('latitude') if d.get('latitude') is not None else 'N/A'}, "
                f"lon={d.get('longitude') if d.get('longitude') is not None else 'N/A'}"
            )
    else:
        lines.append("No persisted SAR scene analysis available.")
    lines.append("")

    corr = report.get("correlation_run")
    lines.append("3. SAR-AIS SPATIAL-TEMPORAL CORRELATION")
    lines.append("---------------------------------------")
    if corr:
        s = corr.get("summary", {})
        lines.append(
            f"Run ID: {corr['correlation_run_id']} | AIS Source: {corr['ais_source_type']} | "
            f"Tolerances: {corr['distance_tolerance_km']} km, ±{corr['time_tolerance_minutes']} min"
        )
        lines.append(
            f"Summary: Matched={s.get('matched_consistent', 0)}, "
            f"Unmatched (Potential AIS-Dark)={s.get('unmatched_potential_dark', 0)}, "
            f"Insufficient Data={s.get('insufficient_data', 0)}, "
            f"MPA Overlaps={s.get('mpa_overlap_count', 0)}"
        )
        for item in corr.get("items", []):
            lines.append(
                f"  - {item['detection_id']}: {item['classification']} | "
                f"AIS={item.get('matched_vessel_name') or 'None'} | "
                f"Dist={item.get('distance_km') if item.get('distance_km') is not None else 'N/A'} km | "
                f"dt={item.get('time_delta_minutes') if item.get('time_delta_minutes') is not None else 'N/A'} min | "
                f"MPA={item.get('mpa_name') or 'Outside'} | {item['reason']}"
            )
    else:
        lines.append("No persisted SAR-AIS correlation run linked.")
    lines.append("")

    mpa = report.get("mpa_context", {})
    lines.append("4. MARINE PROTECTED AREA (MPA) CONTEXT")
    lines.append("--------------------------------------")
    meta = mpa.get("boundary_metadata", {})
    lines.append(f"Boundary Dataset: {meta.get('source_name') or 'Not loaded'} ({meta.get('crs') or 'N/A'})")
    findings = mpa.get("findings", [])
    if findings:
        for f in findings:
            lines.append(f"  - {f['subject_type']} {f['subject_id']}: {f['status']} — {f['explanation']}")
    else:
        lines.append("No georeferenced subjects evaluated against MPA boundaries.")
    lines.append("")

    lines.append("5. ALERTS, ANALYST NOTES & AUDIT TRAIL")
    lines.append("--------------------------------------")
    reviews = report.get("alerts_and_reviews", [])
    if reviews:
        for rev in reviews:
            lines.append(
                f"  - [{rev.get('sourceType', 'ais').upper()} | {rev['status']}] {rev['id']}: {rev['summary']}"
            )
            if rev.get("notes"):
                lines.append(f"    Analyst Notes: {rev['notes']}")
            for hist in rev.get("auditHistory", []):
                lines.append(
                    f"    Audit ({hist.get('created_at')}): {hist.get('action')} -> {hist.get('status')} ({hist.get('note', '')})"
                )
    else:
        lines.append("No alerts/reviews recorded.")
    lines.append("")

    lines.append("6. LIMITATIONS & DISCLAIMERS")
    lines.append("----------------------------")
    for disc in report.get("limitations_and_disclaimers", []):
        lines.append(f"* {disc}")
    return "\n".join(lines) + "\n"


def render_report_csv(report: dict[str, Any]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "report_id",
            "record_type",
            "sar_analysis_id",
            "detection_id",
            "vessel_id",
            "mmsi",
            "vessel_name",
            "classification_or_status",
            "confidence",
            "latitude",
            "longitude",
            "distance_km",
            "time_delta_minutes",
            "inside_mpa",
            "mpa_name",
            "details",
        ]
    )

    rid = report["report_id"]
    corr = report.get("correlation_run")
    if corr:
        for item in corr.get("items", []):
            writer.writerow(
                [
                    rid,
                    "sar_correlation",
                    item["sar_analysis_id"],
                    item["detection_id"],
                    item.get("matched_vessel_id") or "",
                    item.get("matched_mmsi") or "",
                    item.get("matched_vessel_name") or "",
                    item["classification"],
                    item["detection_confidence"],
                    item.get("latitude") if item.get("latitude") is not None else "",
                    item.get("longitude") if item.get("longitude") is not None else "",
                    item.get("distance_km") if item.get("distance_km") is not None else "",
                    item.get("time_delta_minutes") if item.get("time_delta_minutes") is not None else "",
                    item.get("inside_mpa", False),
                    item.get("mpa_name") or "",
                    item["reason"],
                ]
            )
    elif report.get("sar_analysis"):
        sar = report["sar_analysis"]
        for d in sar.get("detections", []):
            writer.writerow(
                [
                    rid,
                    "sar_detection",
                    sar["analysis_id"],
                    d["id"],
                    "",
                    "",
                    "",
                    sar["status"],
                    d["confidence"],
                    d.get("latitude") if d.get("latitude") is not None else "",
                    d.get("longitude") if d.get("longitude") is not None else "",
                    "",
                    "",
                    "",
                    "",
                    f"bbox={d['bbox']}",
                ]
            )

    for rev in report.get("alerts_and_reviews", []):
        writer.writerow(
            [
                rid,
                f"review_{rev.get('sourceType', 'ais')}",
                rev.get("sarAnalysisId") or "",
                rev.get("sarDetectionId") or "",
                rev.get("vesselId") or "",
                "",
                "",
                rev["status"],
                rev.get("confidence") if rev.get("confidence") is not None else "",
                rev.get("latitude") if rev.get("latitude") is not None else "",
                rev.get("longitude") if rev.get("longitude") is not None else "",
                "",
                "",
                bool(rev.get("mpaName")),
                rev.get("mpaName") or "",
                rev["summary"],
            ]
        )
    return buf.getvalue()
