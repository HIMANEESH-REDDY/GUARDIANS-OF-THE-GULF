"""Evidence records and transparent, non-probabilistic scoring."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Iterable

from pydantic import BaseModel, Field

EVIDENCE_SCORE_NOTE = (
    "Heuristic evidence score (weighted rule/signal factors), not a statistically "
    "calibrated probability and not a prediction of wrongdoing."
)


class EvidenceFactor(BaseModel):
    """One named contributor to an evidence score."""

    name: str
    weight: float = Field(..., ge=0.0, le=1.0)
    value: float = Field(..., ge=0.0, le=1.0)
    detail: str = ""

    @property
    def contribution(self) -> float:
        return round(self.weight * self.value, 4)


class EvidenceItem(BaseModel):
    """A source-bound piece of evidence with provenance."""

    id: str
    kind: str
    source: str
    summary: str
    observed_at: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    score: float = Field(default=0.0, ge=0.0, le=1.0)
    score_note: str = EVIDENCE_SCORE_NOTE
    factors: list[EvidenceFactor] = Field(default_factory=list)
    refs: list[str] = Field(default_factory=list)
    data: dict[str, Any] = Field(default_factory=dict)

    @property
    def contribution_total(self) -> float:
        return round(sum(f.contribution for f in self.factors), 4)


@dataclass(frozen=True)
class ScoreResult:
    score: float
    factors: list[EvidenceFactor]

    def __iter__(self):
        """Allow ``score, factors = weighted_score(...)`` for compact call sites."""
        yield self.score
        yield self.factors


def weighted_score(factors: Iterable[tuple[str, float, float, str]]) -> ScoreResult:
    """Build a bounded weighted score from (name, weight, value, detail) tuples.

    Weights are normalised so the score stays in [0, 1] even when callers add
    or remove factors. Every factor remains visible in the output.
    """
    built: list[EvidenceFactor] = []
    total_weight = 0.0
    for name, weight, value, detail in factors:
        w = max(0.0, float(weight))
        v = max(0.0, min(1.0, float(value)))
        built.append(EvidenceFactor(name=name, weight=round(w, 4), value=round(v, 4), detail=detail))
        total_weight += w
    if total_weight <= 0:
        return ScoreResult(score=0.0, factors=built)
    score = sum(f.weight * f.value for f in built) / total_weight
    return ScoreResult(score=round(max(0.0, min(1.0, score)), 4), factors=built)


def make_evidence(
    evidence_id: str,
    kind: str,
    source: str,
    summary: str,
    *,
    observed_at: str | None = None,
    latitude: float | None = None,
    longitude: float | None = None,
    factors: Iterable[tuple[str, float, float, str]] = (),
    refs: Iterable[str] = (),
    data: dict[str, Any] | None = None,
) -> EvidenceItem:
    result = weighted_score(factors)
    return EvidenceItem(
        id=evidence_id,
        kind=kind,
        source=source,
        summary=summary,
        observed_at=observed_at,
        latitude=latitude,
        longitude=longitude,
        score=result.score,
        factors=result.factors,
        refs=list(refs),
        data=data or {},
    )
