import type { ReactNode } from 'react';

interface StatCardProps {
  label: string;
  value: string | number;
  subtitle?: string;
  tone?: 'default' | 'cyan' | 'green' | 'amber' | 'red';
  badge?: string;
  action?: ReactNode;
}

export function StatCard({
  label,
  value,
  subtitle,
  tone = 'default',
  badge,
  action,
}: StatCardProps) {
  return (
    <article className={`os-stat-card tone-${tone}`}>
      <div className="os-stat-head">
        <span className="os-stat-label">{label}</span>
        {badge ? <span className="os-mini-badge">{badge}</span> : null}
      </div>
      <strong className="os-stat-value">{value}</strong>
      <div className="os-stat-foot">
        {subtitle ? <span className="os-stat-sub">{subtitle}</span> : <span />}
        {action}
      </div>
    </article>
  );
}
