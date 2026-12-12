import { fmtPos } from '../../format';
import type { SarDetection } from '../../types';
import { StatusBadge } from '../ui/StatusBadge';

interface DetectionDetailsProps {
  detection: SarDetection | null;
  isDemo: boolean;
  onGoToCorrelation?: () => void;
}

export function DetectionDetails({
  detection,
  isDemo,
  onGoToCorrelation,
}: DetectionDetailsProps) {
  if (!detection) {
    return (
      <div className="os-detail-empty">
        <strong>Select a detection</strong>
        <p>Click a bounding box on the SAR image or select a row in the detections list.</p>
      </div>
    );
  }

  const confPct = Math.round(detection.confidence * 100);
  const confTone = confPct >= 80 ? 'success' : confPct >= 60 ? 'warning' : 'neutral';

  return (
    <div className="os-detection-detail">
      <div className="os-detail-header">
        <div>
          <span className="os-eyebrow">SAR DETECTION</span>
          <h3>{detection.id}</h3>
        </div>
        <StatusBadge
          label={isDemo ? `DEMO · ${confPct}%` : `${confPct}% confidence`}
          tone={isDemo ? 'demo' : confTone}
        />
      </div>

      <div className="os-conf-meter">
        <div className="os-conf-track">
          <div className="os-conf-fill" style={{ width: `${confPct}%` }} />
        </div>
        <span>{confPct}% model confidence</span>
      </div>

      <dl className="os-kv-list">
        <div>
          <dt>Detection label</dt>
          <dd>{detection.label ?? 'Vessel candidate'}</dd>
        </div>
        <div>
          <dt>Bounding box</dt>
          <dd>
            x={detection.bbox.x}, y={detection.bbox.y}, w={detection.bbox.width}, h={detection.bbox.height}{' '}
            ({detection.bbox.unit ?? 'px'})
          </dd>
        </div>
        <div>
          <dt>Geographic position</dt>
          <dd>
            {typeof detection.latitude === 'number' && typeof detection.longitude === 'number'
              ? fmtPos(detection.latitude, detection.longitude)
              : 'Missing geographic metadata'}
          </dd>
        </div>
        <div>
          <dt>Provenance</dt>
          <dd>{isDemo ? 'Illustrative DEMO sample detection' : 'SAR inference API response'}</dd>
        </div>
        {typeof detection.latitude === 'number' && (
          <div>
            <dt>MPA proximity</dt>
            <dd>
              {detection.insideMpa
                ? `Inside ${detection.mpaName ?? 'MPA'} (contextual overlap only)`
                : detection.nearMpa && detection.mpaName
                  ? `Near ${detection.mpaName} (${detection.mpaDistanceKm?.toFixed(1) ?? '—'} km)`
                  : detection.nearestMpaName
                    ? `Outside (${detection.nearestMpaName} at ${detection.mpaDistanceKm?.toFixed(1) ?? '—'} km)`
                    : 'Not inside loaded MPA boundaries'}
            </dd>
          </div>
        )}
      </dl>

      {detection.notes ? <p className="os-callout-note">{detection.notes}</p> : null}

      {onGoToCorrelation ? (
        <button type="button" className="os-btn-primary" onClick={onGoToCorrelation}>
          Correlate with AIS records →
        </button>
      ) : null}
    </div>
  );
}
