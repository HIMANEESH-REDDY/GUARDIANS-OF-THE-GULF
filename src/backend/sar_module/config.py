from pathlib import Path
import os

def module_paths():
    root = Path(os.getenv("OCEANSENTINEL_SAR_DATA_DIR", "data/sar_workspace")).resolve()
    uploads = root / "uploads"
    uploads.mkdir(parents=True, exist_ok=True)
    root.mkdir(parents=True, exist_ok=True)
    return root, uploads, root / "sar_analysis.sqlite3"

MAX_UPLOAD_BYTES = int(os.getenv("OCEANSENTINEL_SAR_MAX_UPLOAD_BYTES", 50 * 1024 * 1024))
ALLOWED_SUFFIXES = {".tif", ".tiff", ".png", ".jpg", ".jpeg"}
