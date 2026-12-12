"""Real SAR ship detection inference service backed by trained YOLOv8 weights."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from src.sar_ml.train_yolo import select_device

DEFAULT_SAR_MODEL_PATH = Path("models/sar_ship_yolov8n.pt")
DEFAULT_SAR_METRICS_PATH = Path("models/sar_metrics.json")


class SarModelNotLoadedError(RuntimeError):
    """Raised when SAR inference is requested before weights are loaded."""


def extract_geotiff_bounds(path: Path) -> tuple[dict[str, float] | None, dict[str, Any]]:
    """Extract WGS84 geographic bounds from GeoTIFF tags when stored in degrees."""
    if path.suffix.lower() not in {".tif", ".tiff"}:
        return None, {}
    try:
        import tifffile

        with tifffile.TiffFile(path) as tif:
            page = tif.pages[0]
            h, w = page.shape[:2]
            tags = {t.name: t.value for t in page.tags.values()}
            meta: dict[str, Any] = {"tiff_shape": [int(h), int(w)]}
            tie = tags.get("ModelTiepointTag")
            scale = tags.get("ModelPixelScaleTag")
            if tie is not None and scale is not None and len(tie) >= 6 and len(scale) >= 2:
                i, j, _k, x0, y0, _z = [float(v) for v in tie[:6]]
                sx, sy = float(scale[0]), float(scale[1])
                if sx > 0 and sy > 0:
                    lon_a = x0 - i * sx
                    lon_b = lon_a + w * sx
                    lat_a = y0 + j * sy
                    lat_b = lat_a - h * sy
                    min_lon, max_lon = min(lon_a, lon_b), max(lon_a, lon_b)
                    min_lat, max_lat = min(lat_a, lat_b), max(lat_a, lat_b)
                    meta["tiepoint"] = [i, j, x0, y0]
                    meta["pixel_scale"] = [sx, sy]
                    if -180.0 <= min_lon < max_lon <= 180.0 and -90.0 <= min_lat < max_lat <= 90.0:
                        return {
                            "minLat": round(min_lat, 6),
                            "minLon": round(min_lon, 6),
                            "maxLat": round(max_lat, 6),
                            "maxLon": round(max_lon, 6),
                        }, meta
                    meta["projected_crs_note"] = (
                        "GeoTIFF uses projected coordinates outside WGS84 degree bounds; "
                        "supply WGS84 bounding coordinates if geospatial projection is required."
                    )
            return None, meta
    except Exception:
        return None, {}


def preprocess_sar_image_to_rgb(path: Path) -> tuple[Image.Image, int, int]:
    """Load TIFF/GeoTIFF/PNG/JPEG/WebP SAR scene and convert to 8-bit 3-channel RGB Image."""
    suffix = path.suffix.lower()
    if suffix in {".tif", ".tiff"}:
        import tifffile

        arr = np.asarray(tifffile.imread(path))
    else:
        with Image.open(path) as im:
            arr = np.asarray(im)

    if arr.ndim == 3:
        if arr.shape[-1] in (3, 4):
            gray = arr[..., :3].astype(np.float32).mean(axis=-1)
        elif arr.shape[0] in (3, 4):
            gray = arr[:3].astype(np.float32).mean(axis=0)
        else:
            gray = arr[0].astype(np.float32)
    elif arr.ndim == 2:
        gray = arr.astype(np.float32)
    else:
        raise ValueError(f"Unsupported SAR array rank {arr.ndim}; expected 2D or RGB image.")

    height, width = gray.shape
    if width < 16 or height < 16:
        raise ValueError(f"Image too small ({width}x{height}); minimum dimension is 16 px.")

    finite = np.isfinite(gray)
    if not finite.any():
        raise ValueError("SAR image contains no finite pixel values.")
    if not finite.all():
        fill = float(np.nanmedian(gray[finite]))
        gray = np.nan_to_num(gray, nan=fill, posinf=fill, neginf=fill)

    # Stretch high-dynamic-range or float/dB SAR intensity to 0-255 uint8
    if np.issubdtype(arr.dtype, np.integer) and arr.dtype == np.uint8 and arr.ndim == 3 and arr.shape[-1] >= 3:
        rgb_img = Image.fromarray(arr[..., :3].astype(np.uint8), mode="RGB")
        return rgb_img, width, height

    lo = float(np.percentile(gray, 1.0))
    hi = float(np.percentile(gray, 99.5))
    if hi <= lo:
        hi = float(gray.max())
        lo = float(gray.min())
    if hi <= lo:
        norm = np.zeros_like(gray, dtype=np.uint8)
    else:
        scaled = np.clip((gray - lo) / (hi - lo), 0.0, 1.0)
        norm = (scaled * 255.0).astype(np.uint8)

    rgb = np.stack([norm, norm, norm], axis=-1)
    return Image.fromarray(rgb, mode="RGB"), width, height


@dataclass
class SarDetectionItem:
    id: str
    confidence: float
    bbox_xywh: list[float]  # [x, y, width, height] in pixels
    pixel_x: float
    pixel_y: float
    latitude: float | None = None
    longitude: float | None = None
    label: str = "ship"


class SarYoloInferenceService:
    """Loads trained YOLOv8 SAR ship detection weights once and executes inference."""

    def __init__(
        self,
        model_path: Path = DEFAULT_SAR_MODEL_PATH,
        metrics_path: Path = DEFAULT_SAR_METRICS_PATH,
    ) -> None:
        self.model_path = Path(model_path)
        self.metrics_path = Path(metrics_path)
        self._model: Any = None
        self._metrics: dict[str, Any] = {}
        self._device: str = "cpu"

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    def load(self) -> None:
        if not self.model_path.exists():
            raise FileNotFoundError(f"Trained SAR YOLO weights not found at {self.model_path}")
        from ultralytics import YOLO

        # Use CPU by default for fast deterministic inference or MPS if available
        self._device = select_device()
        self._model = YOLO(str(self.model_path))
        if self.metrics_path.exists():
            self._metrics = json.loads(self.metrics_path.read_text(encoding="utf-8"))

    def get_info(self) -> dict[str, Any]:
        return {
            "model_loaded": self.is_loaded,
            "model_path": str(self.model_path),
            "architecture": self._metrics.get("model_architecture", "YOLOv8n (SSDD)"),
            "device": self._device,
            "test_metrics": self._metrics.get("test_metrics", {}),
        }

    def predict_image(
        self,
        image_path: Path,
        preview_out: Path | None = None,
        bounds: dict[str, float] | None = None,
        conf_threshold: float = 0.25,
    ) -> tuple[list[SarDetectionItem], int, int]:
        if not self.is_loaded or self._model is None:
            raise SarModelNotLoadedError("SAR YOLO model weights are not loaded.")

        rgb_img, width, height = preprocess_sar_image_to_rgb(image_path)
        if preview_out is not None:
            preview_out.parent.mkdir(parents=True, exist_ok=True)
            rgb_img.save(preview_out, format="PNG")

        results = self._model.predict(
            source=rgb_img,
            imgsz=640,
            conf=conf_threshold,
            device=self._device,
            verbose=False,
        )

        detections: list[SarDetectionItem] = []
        if results and results[0].boxes is not None:
            boxes = results[0].boxes
            for idx, box in enumerate(boxes):
                x1, y1, x2, y2 = [float(v) for v in box.xyxy[0].tolist()]
                conf = float(box.conf[0])
                bw = max(1.0, x2 - x1)
                bh = max(1.0, y2 - y1)
                cx = x1 + bw / 2.0
                cy = y1 + bh / 2.0

                lat: float | None = None
                lon: float | None = None
                if bounds is not None:
                    lat = bounds["maxLat"] - (cy / max(1.0, float(height))) * (
                        bounds["maxLat"] - bounds["minLat"]
                    )
                    lon = bounds["minLon"] + (cx / max(1.0, float(width))) * (
                        bounds["maxLon"] - bounds["minLon"]
                    )
                    if not (math.isfinite(lat) and math.isfinite(lon)):
                        lat = lon = None
                    else:
                        lat = round(lat, 6)
                        lon = round(lon, 6)

                detections.append(
                    SarDetectionItem(
                        id=f"sar-ship-{idx + 1}",
                        confidence=round(conf, 4),
                        bbox_xywh=[round(x1, 1), round(y1, 1), round(bw, 1), round(bh, 1)],
                        pixel_x=round(cx, 1),
                        pixel_y=round(cy, 1),
                        latitude=lat,
                        longitude=lon,
                        label="ship",
                    )
                )
        return detections, width, height
