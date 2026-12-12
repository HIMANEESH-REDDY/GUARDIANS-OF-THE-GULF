import { fmtUtc } from '../../format';
import type { ReviewItem, VesselObservation } from '../../types';
import { StatusBadge, type BadgeTone } from '../ui/StatusBadge';

export const REVIEW_STATUS_LABELS: Record<ReviewItem['status'], string> = {
  new: 'New',
  reviewing: 'Under review',
  resolved: 'Resolved',
  escalated: 'Escalated',
  dismissed: 'False positive',
};

const STATUS_TONE: Record<ReviewItem['status'], BadgeTone> = {
  new: 'warning',
  reviewing: 'info',
  resolved: 'success',
  escalated: 'danger',
  dismissed: 'neutral',
};

interface AlertCardProps {
  review: ReviewItem;
  vessel?: VesselObservation;
  selected: boolean;
  onSelect: () => void;
}

export function AlertCard({ review, vessel, selected, onSelect }: AlertCardProps) {
  const kindLabel =
    review.kind === 'reporting_gap'
      ? 'Reporting gap'
      : review.kind === 'inconsistent_observation'
        ? 'Inconsistent observation'
        : 'Observation review';

  const riskPct = typeof review.confidence === 'number' ? Math.round(review.confidence * 100) : null;

  return (
    <button
      type="button"
      className={`os-alert-card ${selected ? 'is-selected' : ''}`}
      onClick={onSelect}
      aria-pressed={selected}
    >
      <div className="os-alert-card-top">
        <span className="os-alert-id">{review.id}</span>
        <StatusBadge label={REVIEW_STATUS_LABELS[review.status]} tone={STATUS_TONE[review.status]} />
      </div>
      <div className="os-alert-card-title">
        <strong>{kindLabel}</strong>
        <StatusBadge
          label={review.sourceType === 'sar' ? 'SAR' : 'AIS'}
          tone={review.sourceType === 'sar' ? 'warning' : 'info'}
        />
        {review.mpaName ? <StatusBadge label={`MPA: ${review.mpaName}`} tone="neutral" /> : null}
        {review.synthetic ? <StatusBadge label="DEMO" tone="demo" /> : null}
      </div>
      <p className="os-alert-card-summary">{review.summary}</p>
      <div className="os-alert-card-meta">
        <span>{vessel ? `${vessel.name ?? vessel.id}` : review.vesselId ?? 'Unlinked'}</span>
        <span>{fmtUtc(review.observedAt)}</span>
        {riskPct !== null ? <span>Score: {riskPct}%</span> : null}
      </div>
    </button>
  );
}
