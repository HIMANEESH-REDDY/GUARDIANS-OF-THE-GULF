"""Offline XGBoost evaluation of aggregate benchmark quality, not individual observations."""
import json
import math
import unittest
import sys

FIELDS = ('vision_accuracy', 'activity_accuracy', 'vision_count', 'activity_count')

def validate(rows):
    if not isinstance(rows, list) or len(rows) < 8:
        raise ValueError('At least eight independently audited benchmark batches required')
    groups, labels = set(), set()
    for r in rows:
        if not isinstance(r, dict) or set(r) != set(FIELDS) | {'batch_group', 'audit_pass'}:
            raise ValueError('Aggregate benchmark fields only')
        if not isinstance(r['batch_group'], str) or not r['batch_group']:
            raise ValueError('Missing batch group')
        groups.add(r['batch_group'])
        for k in FIELDS[:2]:
            v = r[k]
            if type(v) not in (float, int) or not math.isfinite(v) or not 0 <= v <= 1:
                raise ValueError('Invalid aggregate accuracy')
        for k in FIELDS[2:]:
            if type(r[k]) is not int or r[k] < 50:
                raise ValueError('Each batch must summarize at least 50 records per source')
        if type(r['audit_pass']) is not int or r['audit_pass'] not in (0, 1):
            raise ValueError('Independent benchmark audit label required')
        labels.add(r['audit_pass'])
    if len(groups) < 2 or labels != {0, 1}:
        raise ValueError('Both classes and multiple groups required')
    return groups

def evaluate(train, test):
    if validate(train) & validate(test):
        raise ValueError('Training and testing groups overlap')
    import numpy as np
    from xgboost import XGBClassifier
    def arrays(rows):
        return (np.array([[r[k] for k in FIELDS] for r in rows], dtype=float),
                np.array([r['audit_pass'] for r in rows], dtype=int))
    x, y = arrays(train)
    tx, ty = arrays(test)
    model = XGBClassifier(n_estimators=32, max_depth=2, learning_rate=.15,
                          objective='binary:logistic', eval_metric='logloss',
                          random_state=17, n_jobs=1, tree_method='hist')
    model.fit(x, y)
    p = model.predict_proba(tx)[:, 1]
    return {'scope': 'aggregate benchmark audit research', 'algorithm': 'XGBClassifier',
            'train_batches': len(train), 'test_batches': len(test),
            'accuracy': float(np.mean((p >= .5) == ty)),
            'brier': float(np.mean((p - ty)**2)),
            'baseline_brier': float(np.mean((y.mean() - ty)**2)),
            'checkpoint_exported': False, 'per_observation_prediction': False}

def fixture(prefix):
    return [dict(vision_accuracy=.9 if i % 2 else .5, activity_accuracy=.85 if i % 2 else .45,
                 vision_count=100+i, activity_count=150+i, batch_group=f'{prefix}-{i}', audit_pass=i%2)
            for i in range(24)]

class Tests(unittest.TestCase):
    def test_fit(self):
        result = evaluate(fixture('train'), fixture('test'))
        self.assertGreater(result['accuracy'], .5)
        self.assertLess(result['brier'], result['baseline_brier'])
        self.assertFalse(result['checkpoint_exported'])
    def test_overlap(self):
        with self.assertRaises(ValueError): evaluate(fixture('same'), fixture('same'))
    def test_small_batch(self):
        rows = fixture('train'); rows[0]['vision_count'] = 1
        with self.assertRaises(ValueError): validate(rows)
    def test_bad_metric(self):
        rows = fixture('train'); rows[0]['vision_accuracy'] = float('nan')
        with self.assertRaises(ValueError): validate(rows)
    def test_extra_field(self):
        rows = fixture('train'); rows[0]['identifier'] = 'extra'
        with self.assertRaises(ValueError): validate(rows)

if __name__ == '__main__':
    if '--self-test' in sys.argv:
        unittest.main(argv=[__file__], verbosity=2)
    else:
        print(json.dumps({'algorithm':'XGBClassifier', 'status':'implementation_only',
                          'actual_training':'not performed', 'scope':'aggregate benchmark audit'}, indent=2))
