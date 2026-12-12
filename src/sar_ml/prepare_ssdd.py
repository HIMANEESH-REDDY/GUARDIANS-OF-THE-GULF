"""Prepare and validate Official SSDD (COCO format) into leak-free YOLO format."""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import shutil
from collections import defaultdict
from pathlib import Path
from typing import Any

from PIL import Image

DEFAULT_SSDD_ROOT = Path.home() / "Downloads" / "Official-SSDD-OPEN" / "BBox_SSDD" / "coco_style"
DEFAULT_OUT_DIR = Path("data/ssdd_yolo")


def _load_coco(ann_path: Path) -> tuple[dict[int, dict[str, Any]], dict[int, list[dict[str, Any]]]]:
    raw = json.loads(ann_path.read_text(encoding="utf-8"))
    images = {int(im["id"]): im for im in raw["images"]}
    anns_by_img: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for ann in raw["annotations"]:
        anns_by_img[int(ann["image_id"])].append(ann)
    return images, anns_by_img


def _sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _coco_to_yolo_lines(
    anns: list[dict[str, Any]],
    width: int,
    height: int,
) -> tuple[list[str], int]:
    lines: list[str] = []
    skipped = 0
    for ann in anns:
        x, y, bw, bh = [float(v) for v in ann["bbox"]]
        x1 = max(0.0, min(float(width), x))
        y1 = max(0.0, min(float(height), y))
        x2 = max(0.0, min(float(width), x + bw))
        y2 = max(0.0, min(float(height), y + bh))
        cw = x2 - x1
        ch = y2 - y1
        if cw <= 1.0 or ch <= 1.0:
            skipped += 1
            continue
        xc = (x1 + x2) / (2.0 * width)
        yc = (y1 + y2) / (2.0 * height)
        nw = cw / width
        nh = ch / height
        lines.append(f"0 {xc:.6f} {yc:.6f} {nw:.6f} {nh:.6f}")
    return lines, skipped


def _write_split(
    records: list[dict[str, Any]],
    out_root: Path,
    split_name: str,
) -> dict[str, int]:
    img_out = out_root / "images" / split_name
    lbl_out = out_root / "labels" / split_name
    img_out.mkdir(parents=True, exist_ok=True)
    lbl_out.mkdir(parents=True, exist_ok=True)

    written_imgs = 0
    written_boxes = 0
    skipped_boxes = 0
    for rec in records:
        src_path: Path = rec["path"]
        dst_img = img_out / src_path.name
        dst_lbl = lbl_out / f"{src_path.stem}.txt"
        shutil.copy2(src_path, dst_img)
        lines, skipped = _coco_to_yolo_lines(rec["anns"], rec["width"], rec["height"])
        dst_lbl.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
        written_imgs += 1
        written_boxes += len(lines)
        skipped_boxes += skipped

    return {
        "images": written_imgs,
        "boxes": written_boxes,
        "skipped_boxes": skipped_boxes,
    }


def prepare_ssdd_dataset(
    ssdd_coco_root: Path = DEFAULT_SSDD_ROOT,
    out_dir: Path = DEFAULT_OUT_DIR,
    val_fraction: float = 0.15,
    seed: int = 42,
) -> dict[str, Any]:
    """Validate SSDD images/annotations, remove train<->test hash leakage, and export YOLO splits."""
    ann_dir = ssdd_coco_root / "annotations"
    img_dir = ssdd_coco_root / "images"

    if not ann_dir.is_dir() or not img_dir.is_dir():
        raise FileNotFoundError(f"SSDD COCO directory not found at {ssdd_coco_root}")

    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    def collect(json_name: str, folder_name: str) -> list[dict[str, Any]]:
        imgs, anns_map = _load_coco(ann_dir / json_name)
        items: list[dict[str, Any]] = []
        for im_id, im in sorted(imgs.items()):
            p = img_dir / folder_name / im["file_name"]
            if not p.exists():
                raise FileNotFoundError(f"Missing SSDD image: {p}")
            with Image.open(p) as pil_im:
                w, h = pil_im.size
            items.append(
                {
                    "id": im_id,
                    "file_name": im["file_name"],
                    "path": p,
                    "sha256": _sha256_file(p),
                    "width": w,
                    "height": h,
                    "anns": anns_map.get(im_id, []),
                }
            )
        return items

    raw_train = collect("train.json", "train")
    test_records = collect("test.json", "test")
    inshore_records = collect("test_inshore.json", "test_inshore")
    offshore_records = collect("test_offshore.json", "test_offshore")

    test_hashes = {r["sha256"] for r in test_records}

    # Prevent data leakage and exact-byte duplicates inside train
    seen_train_hashes: set[str] = set()
    clean_train_pool: list[dict[str, Any]] = []
    removed_test_leakage = 0
    removed_train_dups = 0
    for rec in raw_train:
        h = rec["sha256"]
        if h in test_hashes:
            removed_test_leakage += 1
            continue
        if h in seen_train_hashes:
            removed_train_dups += 1
            continue
        seen_train_hashes.add(h)
        clean_train_pool.append(rec)

    rng = random.Random(seed)
    shuffled = list(clean_train_pool)
    rng.shuffle(shuffled)
    val_count = max(1, int(round(len(shuffled) * val_fraction)))
    val_records = shuffled[:val_count]
    train_records = shuffled[val_count:]

    stats = {
        "train": _write_split(train_records, out_dir, "train"),
        "val": _write_split(val_records, out_dir, "val"),
        "test": _write_split(test_records, out_dir, "test"),
        "test_inshore": _write_split(inshore_records, out_dir, "test_inshore"),
        "test_offshore": _write_split(offshore_records, out_dir, "test_offshore"),
    }

    yaml_text = "\n".join(
        [
            f"path: {out_dir.resolve()}",
            "train: images/train",
            "val: images/val",
            "test: images/test",
            "names:",
            "  0: ship",
            "",
        ]
    )
    (out_dir / "dataset.yaml").write_text(yaml_text, encoding="utf-8")

    # Separate YAMLs for inshore / offshore evaluation
    for sub in ("test_inshore", "test_offshore"):
        sub_yaml = "\n".join(
            [
                f"path: {out_dir.resolve()}",
                "train: images/train",
                f"val: images/{sub}",
                f"test: images/{sub}",
                "names:",
                "  0: ship",
                "",
            ]
        )
        (out_dir / f"{sub}.yaml").write_text(sub_yaml, encoding="utf-8")

    summary = {
        "source_root": str(ssdd_coco_root),
        "output_root": str(out_dir.resolve()),
        "raw_train_images": len(raw_train),
        "removed_train_test_hash_leakage": removed_test_leakage,
        "removed_train_exact_duplicates": removed_train_dups,
        "clean_train_pool": len(clean_train_pool),
        "val_fraction": val_fraction,
        "seed": seed,
        "splits": stats,
    }
    (out_dir / "dataset_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Prepare SSDD dataset in YOLO format.")
    parser.add_argument("--ssdd-root", type=Path, default=DEFAULT_SSDD_ROOT)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--val-fraction", type=float, default=0.15)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()
    summary = prepare_ssdd_dataset(args.ssdd_root, args.out, args.val_fraction, args.seed)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
