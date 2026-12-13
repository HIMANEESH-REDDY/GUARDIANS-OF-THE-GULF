"""Citation-checked maritime intelligence reasoning over engine evidence."""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from src.intelligence.llm.provider import (
    LLMConfig,
    LLMNotConfigured,
    LLMProvider,
    LLMRequestError,
)
from src.intelligence.schemas import IntelligenceAnswer, IntelligenceCase

_CITATION = re.compile(r"EV-[A-Za-z0-9_.:-]+")

logger = logging.getLogger(__name__)

SYSTEM_PROMPT = """You are the STARFORGE maritime evidence intelligence layer.
You explain evidence produced by deterministic engines. You must not invent vessels,
positions, timestamps, detections, or correlations.

Rules:
- Use ONLY the evidence catalogue supplied by the user.
- Cite evidence IDs exactly as given, in square brackets, e.g. [EV-SAR-SAR-1-0001].
- Distinguish observations from inferences. Say "not established" when evidence is missing.
- Never describe an evidence score as a probability or as proof of wrongdoing.
- Provide plausible alternative explanations.
- Recommend concrete verification steps.
- Return a single JSON object with keys: answer, key_findings, alternative_explanations,
  missing_evidence, recommended_checks.
"""


def _catalogue(case: IntelligenceCase) -> list[dict[str, Any]]:
    items = []
    for item in case.evidence:
        items.append(
            {
                "id": item.id,
                "kind": item.kind,
                "source": item.source,
                "summary": item.summary,
                "observed_at": item.observed_at,
                "latitude": item.latitude,
                "longitude": item.longitude,
                "evidence_score": item.score,
                "score_note": item.score_note,
                "refs": item.refs,
                "data": item.data,
            }
        )
    return items


def _valid_ids(case: IntelligenceCase) -> set[str]:
    return {item.id for item in case.evidence} | {a.evidence_id for a in case.alerts} | {
        c.evidence_id for c in case.fusion
    } | {c.evidence_id for c in case.sar_candidates}


def _clean_citations(text: str, valid: set[str]) -> tuple[str, list[str]]:
    found: list[str] = []

    def replace(match: re.Match[str]) -> str:
        token = match.group(0)
        if token in valid:
            found.append(token)
            return f"[{token}]"
        return "[citation removed: unknown evidence id]"

    cleaned = _CITATION.sub(replace, text)
    return cleaned, sorted(set(found))


def _fallback(case: IntelligenceCase) -> IntelligenceAnswer:
    ordered = sorted(case.evidence, key=lambda item: item.score, reverse=True)
    top = ordered[:4]
    findings = []
    for item in top:
        findings.append(f"{item.summary} [{item.id}]")
    if not findings:
        findings.append("No deterministic evidence has been produced for this case yet.")

    alerts = case.alerts
    alternatives: list[str] = []
    for alert in alerts[:3]:
        alternatives.extend(alert.alternative_explanations)
    for item in case.fusion:
        if item.status != "matched":
            alternatives.extend(item.alternatives)
    alternatives = list(dict.fromkeys(alternatives))[:6]

    missing = []
    if not case.sar_candidates:
        missing.append("No SAR candidate evidence in this case.")
    if not alerts:
        missing.append("No AIS rule alerts in this case.")
    if not case.fusion:
        missing.append("No SAR/AIS correlation result in this case.")
    if case.vessel and not case.vessel.get("mmsi"):
        missing.append("No MMSI/identity in the supplied vessel record.")

    counts: dict[str, int] = {}
    for item in case.evidence:
        counts[item.kind] = counts.get(item.kind, 0) + 1
    inventory = ", ".join(f"{value} {key}" for key, value in sorted(counts.items())) or "no evidence"

    answer = (
        f"Case {case.case_id} contains {inventory}. "
        + (f"Strongest current evidence: {top[0].summary} [{top[0].id}]. " if top else "")
        + "This is a correlation and rule-based assessment; it is not proof of wrongdoing."
    )
    return IntelligenceAnswer(
        mode="rules",
        model=None,
        answer=answer,
        key_findings=findings,
        alternative_explanations=alternatives,
        missing_evidence=missing,
        recommended_checks=[
            "Review the source timestamps and the AIS coverage for the scene area.",
            "Confirm the SAR detection against an independent image or optical pass.",
            "Check vessel identity, registry and any authorised-entry permit.",
            "Record an analyst decision with rationale; do not act on the score alone.",
        ],
        citations=[item.id for item in top],
    )


def _strip_fences(raw: str) -> str:
    text = raw.strip()
    if text.startswith("```"):
        text = re.sub(r"^```[A-Za-z0-9_-]*\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    return text.strip()


def _parse_llm_json(raw: str, case: IntelligenceCase) -> IntelligenceAnswer:
    valid = _valid_ids(case)
    try:
        payload = json.loads(_strip_fences(raw))
    except json.JSONDecodeError as exc:
        raise LLMRequestError(f"LLM did not return valid JSON: {exc}") from exc
    if not isinstance(payload, dict):
        raise LLMRequestError("LLM JSON was not an object")

    answer_text = str(payload.get("answer", "")).strip()
    findings = [str(item) for item in payload.get("key_findings", []) if str(item).strip()]
    alternatives = [str(item) for item in payload.get("alternative_explanations", []) if str(item).strip()]
    missing = [str(item) for item in payload.get("missing_evidence", []) if str(item).strip()]
    checks = [str(item) for item in payload.get("recommended_checks", []) if str(item).strip()]

    if not answer_text:
        raise LLMRequestError("LLM answer was empty")

    cleaned_answer, citations = _clean_citations(answer_text, valid)
    cleaned_findings = []
    for finding in findings:
        cleaned, found = _clean_citations(finding, valid)
        citations.extend(found)
        cleaned_findings.append(cleaned)
    if not findings:
        cleaned_findings = [cleaned_answer]

    if not citations:
        # Unsupported prose is replaced rather than trusted.
        return _fallback(case)

    return IntelligenceAnswer(
        mode="llm",
        model=None,
        answer=cleaned_answer,
        key_findings=cleaned_findings,
        alternative_explanations=alternatives,
        missing_evidence=missing,
        recommended_checks=checks,
        citations=sorted(set(citations)),
    )


class MaritimeIntelligenceEngine:
    """One reasoning service; no model may create evidence on its own."""

    def __init__(self, provider: LLMProvider | None = None) -> None:
        self.provider = provider or LLMProvider()
        self.last_error: str | None = None
        self.last_mode: str | None = None

    @property
    def config(self) -> LLMConfig:
        return self.provider.config

    def status(self) -> dict[str, Any]:
        payload = self.config.status()
        payload["last_error"] = self.last_error
        payload["last_answer_mode"] = self.last_mode
        payload["last_provider"] = self.provider.last_provider
        payload["last_model"] = self.provider.last_model
        return payload

    def answer(self, case: IntelligenceCase, question: str) -> IntelligenceAnswer:
        if not case.evidence:
            self.last_mode = "rules"
            self.last_error = "No evidence in the case; nothing for the reasoning layer to interpret."
            return _fallback(case)
        if not self.config.configured:
            self.last_mode = "rules"
            self.last_error = "LLM not configured (set STARFORGE_LLM_BASE_URL and STARFORGE_LLM_MODEL)."
            return _fallback(case)

        catalogue = json.dumps(_catalogue(case), ensure_ascii=False, indent=2)
        user = (
            f"Case: {case.title}\nCase id: {case.case_id}\n"
            f"Vessel: {json.dumps(case.vessel or {}, ensure_ascii=False)}\n"
            f"Question: {question or 'Explain what the evidence supports and what remains unresolved.'}\n\n"
            f"Evidence catalogue:\n{catalogue}\n\n"
            "Answer only from the catalogue. Cite evidence ids in square brackets."
        )
        try:
            raw = self.provider.complete(SYSTEM_PROMPT, user, json_mode=True)
            result = _parse_llm_json(raw, case)
            result.model = self.provider.last_model or self.config.model
            self.last_error = None
            self.last_mode = result.mode
            return result
        except (LLMNotConfigured, LLMRequestError) as exc:
            self.last_mode = "rules"
            self.last_error = str(exc)
            logger.warning("LLM reasoning failed; using rules fallback: %s", exc)
            return _fallback(case)

    def report_markdown(self, case: IntelligenceCase, answer: IntelligenceAnswer | None = None) -> str:
        answer = answer or self.answer(case, "Summarise this case for an intelligence report.")
        lines: list[str] = [
            f"# STARFORGE Intelligence Report — {case.title}",
            "",
            f"- **Case:** {case.case_id}",
            f"- **Reasoning mode:** {answer.mode}",
            f"- **Scene time:** {case.observed_at or 'not supplied'}",
            f"- **Position:** "
            + (f"{case.latitude:.4f}, {case.longitude:.4f}" if case.latitude is not None and case.longitude is not None else "not supplied"),
            "",
            "## Assessment",
            "",
            answer.answer,
            "",
            "## Key findings",
            "",
        ]
        lines.extend(f"- {item}" for item in answer.key_findings or ["None recorded."])
        lines.extend(["", "## Evidence register", ""])
        if case.evidence:
            lines.append("| ID | Kind | Observation | Score |")
            lines.append("| --- | --- | --- | --- |")
            for item in case.evidence:
                summary = item.summary.replace("|", "/")
                lines.append(f"| {item.id} | {item.kind} | {summary} | {item.score:.2f} |")
        else:
            lines.append("No evidence items.")
        lines.extend(["", "## AIS alerts", ""])
        if case.alerts:
            for alert in case.alerts:
                lines.append(f"- **{alert.rule}** ({alert.severity}): {alert.summary} [{alert.evidence_id}]")
        else:
            lines.append("None.")
        lines.extend(["", "## SAR/AIS correlation", ""])
        if case.fusion:
            for item in case.fusion:
                lines.append(f"- {item.candidate_id}: **{item.status}** — {item.explanation} [{item.evidence_id}]")
        else:
            lines.append("None.")
        lines.extend(["", "## Alternative explanations", ""])
        lines.extend(f"- {item}" for item in answer.alternative_explanations or ["None supplied."])
        lines.extend(["", "## Missing evidence / limitations", ""])
        lines.extend(f"- {item}" for item in answer.missing_evidence or ["None supplied."])
        lines.append("- Evidence scores are transparent heuristic weights, not calibrated probabilities.")
        lines.append("- Human review is required before any operational action.")
        lines.extend(["", "## Recommended checks", ""])
        lines.extend(f"- {item}" for item in answer.recommended_checks or ["None supplied."])
        lines.extend(["", "## Citations", ""])
        lines.append(", ".join(answer.citations) if answer.citations else "No citations.")
        lines.append("")
        return "\n".join(lines)
