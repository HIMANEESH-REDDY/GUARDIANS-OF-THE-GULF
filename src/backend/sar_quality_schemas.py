"""API schemas for non-identifying SAR scene-quality assessment and review."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

SarQualityReviewStatus = Literal["pending", "accepted", "rejected", "needs_more_data"]


class SarSceneQualityAssessmentRequest(BaseModel):
    """Scene-level quality metadata only; no vessel or location identifiers are accepted."""

    model_config = ConfigDict(extra="forbid")

    scene_token: str = Field(
        ...,
        pattern=r"^[0-9a-f]{64}$",
        description="Opaque SHA-256 token; do not submit a raw scene name or file path.",
    )
    valid_pixel_fraction: float | None = Field(default=None, ge=0.0, le=1.0)
    nodata_fraction: float | None = Field(default=None, ge=0.0, le=1.0)
    saturation_fraction: float | None = Field(default=None, ge=0.0, le=1.0)
    incidence_angle_deg: float | None = Field(default=None, ge=0.0, le=70.0)
    geolocation_rmse_m: float | None = Field(default=None, ge=0.0, le=1000.0)
    range_pixel_spacing_m: float | None = Field(default=None, gt=0.0, le=1000.0)
    azimuth_pixel_spacing_m: float | None = Field(default=None, gt=0.0, le=1000.0)
    signal_to_noise_db: float | None = Field(default=None, ge=-100.0, le=150.0)
    speckle_cv: float | None = Field(default=None, ge=0.0, le=50.0)
    polarization_count: int | None = Field(default=None, ge=1, le=4)
    radiometric_calibrated: bool | None = None
    thermal_noise_removed: bool | None = None
    terrain_corrected: bool | None = None
    metadata_completeness: float | None = Field(default=None, ge=0.0, le=1.0)
    acquisition_age_hours: float | None = Field(default=None, ge=0.0, le=200000.0)

    @model_validator(mode="after")
    def validate_scene_consistency(self) -> "SarSceneQualityAssessmentRequest":
        if (
            self.valid_pixel_fraction is not None
            and self.nodata_fraction is not None
            and abs(self.valid_pixel_fraction + self.nodata_fraction - 1.0) > 0.08
        ):
            raise ValueError("valid_pixel_fraction and nodata_fraction must approximately sum to 1")
        if (
            self.valid_pixel_fraction is not None
            and self.saturation_fraction is not None
            and self.saturation_fraction > self.valid_pixel_fraction
        ):
            raise ValueError("saturation_fraction cannot exceed valid_pixel_fraction")
        return self


class SarSceneQualityReviewUpdate(BaseModel):
    """Human review decision for one stored scene-quality assessment."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["accepted", "rejected", "needs_more_data"]
    notes: str | None = Field(default=None, max_length=2000)
