"""Reproduce the frozen historical benchmark using the original local artifacts."""
import argparse
import base64
import csv
import hashlib
import io
import json
import zipfile
from pathlib import Path

BUNDLE = '9bf44552bfb5cb9fcdf7daafdd6e860442438f42dbe6e38c4aa91e3b61e43f37'
HOLDOUT = '8f283a672bc952da6f70f5547dfd8b01bcc709e6bb70036bdac8dc1fc7c903c5'
EXPORT = 'ef8f8aa7a239e9f3f3b786b1438050ac2b23f0cf5200a3de943ec1f138af8b61'
CHECKPOINT = '5cef54f85a11318965ded8ed8279d2ccd70613e93c0a464d4b7064171d2d61c0'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_hash(data, expected, name):
    require(hashlib.sha256(data).hexdigest() == expected, f'{name}: SHA-256 mismatch')


def verify(bundle, holdout):
    import torch
    import numpy as np
    from PIL import Image
    archive = bundle.read_bytes()
    data = holdout.read_bytes()
    verify_hash(archive, BUNDLE, 'original model bundle')
    verify_hash(data, HOLDOUT, 'historical holdout')
    with zipfile.ZipFile(io.BytesIO(archive)) as z:
        model_bytes = z.read('starforge.ts')
        verify_hash(model_bytes, EXPORT, 'TorchScript export')
        verify_hash(z.read('starforge.pt'), CHECKPOINT, 'checkpoint')
        reference = list(csv.DictReader(io.StringIO(z.read('predictions.csv').decode())))
    rows = [json.loads(line) for line in data.splitlines()]
    require(len(rows) == len(reference) == 804, 'unexpected holdout size')
    images, labels = [], []
    for row in rows:
        with Image.open(io.BytesIO(base64.b64decode(row['image'], validate=True))) as im:
            require(im.size == (80, 80) and im.mode == 'RGB', 'invalid historical chip')
            images.append(np.array(im))
        labels.append(['no_ship', 'ship'].index(row['completion']))
    torch.set_num_threads(1)
    model = torch.jit.load(io.BytesIO(model_bytes), map_location='cpu').eval()
    with torch.inference_mode():
        scores = model(torch.from_numpy(np.stack(images))).cpu().numpy()
    require(scores.shape == (804, 2) and np.isfinite(scores).all(), 'invalid model scores')
    require(np.allclose(scores.sum(1), 1, atol=1e-5), 'invalid score normalization')
    p = scores[:, 1]
    predicted = (p >= .5).astype(int)
    names = np.array(['NO_SHIP', 'SHIP'])[predicted]
    decisions = np.where(np.maximum(p, 1-p) >= .9, names, 'ABSTAIN')
    for i, row in enumerate(reference):
        require(int(row['line']) == i+1, 'reference row ordering mismatch')
        require(row['truth'] == ['no_ship', 'ship'][labels[i]], 'reference truth mismatch')
        require(row['binary'] == names[i] and row['decision'] == decisions[i], f'prediction mismatch at row {i+1}')
    error = float(np.max(np.abs(p - np.array([float(r['ship_score']) for r in reference]))))
    require(error <= 1e-5, 'reference score tolerance exceeded')
    y = np.array(labels)
    tn, fp, fn, tp = np.bincount(2*y+predicted, minlength=4).tolist()
    require((tn, fp, fn, tp) == (589, 0, 1, 214), 'confusion matrix mismatch')
    return {'scope': 'fixed historical optical holdout only', 'torch': torch.__version__,
            'samples': len(y), 'matched_predictions': len(y), 'matched_review_decisions': len(y),
            'max_score_error': error, 'matrix': [[tn, fp], [fn, tp]],
            'accuracy': (tn+tp)/len(y), 'precision': tp/(tp+fp), 'recall': tp/(tp+fn),
            'f1': 2*tp/(2*tp+fp+fn), 'fpr': fp/(fp+tn),
            'abstentions': int((decisions == 'ABSTAIN').sum()),
            'errors_not_abstained': int(((y != predicted) & (decisions != 'ABSTAIN')).sum())}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bundle', type=Path, required=True)
    parser.add_argument('--holdout', type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(verify(args.bundle, args.holdout), indent=2))
