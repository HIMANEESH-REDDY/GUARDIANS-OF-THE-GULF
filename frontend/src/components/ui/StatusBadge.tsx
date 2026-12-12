export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'demo';

interface StatusBadgeProps {
  label: string;
  tone?: BadgeTone;
}

export function StatusBadge({ label, tone = 'neutral' }: StatusBadgeProps) {
  return <span className={`os-status-badge tone-${tone}`}>{label}</span>;
}
