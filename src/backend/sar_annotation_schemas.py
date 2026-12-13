"""Validated contracts for Sentinel-1 scene review and dataset approval."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class SarSceneAnnotationCriteria(BaseModel):
    model_config = ConfigDict(extra="forbid")

    radiometric_calibration_verified: bool | None = None
    thermal_noise_status_verified: bool | None = None
    terrain_correction_verified: bool | None = None
    geolocation_quality_verified: bool | None = None
    coverage_acceptable: bool | None = None
    saturation_acceptable: bool | None = None
    metadata_consistent: bool | None = None


class SarSceneAnnotationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reviewer_tag: str = Field(
        min_length=2,
        max_length=40,
        pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$",
        description="Non-identifying analyst handle; do not enter an email address.",
    )
    decision: Literal["usable", "unusable", "needs_more_data"]
    criteria: SarSceneAnnotationCriteria = Field(default_factory=SarSceneAnnotationCriteria)
    evidence_refs: list[str] = Field(min_length=1, max_length=20)
    notes: str = Field(min_length=8, max_length=2000)


class SarSceneAnnotationApproval(BaseModel):
    model_config = ConfigDict(extra="forbid")

    approver_tag: str = Field(
        min_length=2,
        max_length=40,
        pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$",
        description="Independent non-identifying approver handle.",
    )
