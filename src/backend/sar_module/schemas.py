from pydantic import BaseModel, Field
from typing import Literal

Classification = Literal["Consistent Observation", "Potential Anomaly", "Insufficient Data"]

class SessionCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    distance_tolerance_km: float = Field(default=5.0, gt=0, le=500)
    time_tolerance_minutes: float = Field(default=60.0, gt=0, le=10080)
    # Mark demo/synthetic data explicitly. Real uploads default to False.
    synthetic: bool = False

class DetectionSettings(BaseModel):
    sigma_threshold: float = Field(default=3.8, ge=1.5, le=12)
    guard_radius: int = Field(default=3, ge=1, le=20)
    background_radius: int = Field(default=12, ge=5, le=60)
    min_area_px: int = Field(default=3, ge=1, le=10000)
    max_area_px: int = Field(default=2000, ge=1, le=100000)

class MatchSettings(BaseModel):
    distance_tolerance_km: float = Field(default=5.0, gt=0, le=500)
    time_tolerance_minutes: float = Field(default=60.0, gt=0, le=10080)

class ReviewUpdate(BaseModel):
    review_status: Literal["new", "confirmed", "dismissed", "escalated"] | None = None
    analyst_notes: str | None = Field(default=None, max_length=4000)
