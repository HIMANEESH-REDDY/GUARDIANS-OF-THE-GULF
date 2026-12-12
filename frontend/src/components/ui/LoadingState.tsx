interface LoadingStateProps {
  title?: string;
  detail?: string;
}

export function LoadingState({
  title = 'Loading maritime data…',
  detail,
}: LoadingStateProps) {
  return (
    <div className="os-state-box" role="status" aria-live="polite">
      <span className="os-spinner" aria-hidden="true" />
      <div>
        <strong>{title}</strong>
        {detail ? <p>{detail}</p> : null}
      </div>
    </div>
  );
}
