import IntelligencePanel from '../components/IntelligencePanel';
import { StatusBadge } from '../components/ui/StatusBadge';

interface IntelligencePageProps {
  apiBaseUrl: string;
  selectedVesselId: string | null;
  selectedVesselName?: string;
}

export function IntelligencePage({
  apiBaseUrl,
  selectedVesselId,
  selectedVesselName,
}: IntelligencePageProps) {
  return (
    <div className="os-page intel-page">
      <section className="os-banner-info">
        <div>
          <span className="os-eyebrow">DETERMINISTIC EVIDENCE + CITATION-BOUND REASONING</span>
          <h2>SAR, AIS and fusion evidence</h2>
          <p>
            The signal-processing and rule engines produce every detection, alert and correlation.
            The optional language layer may only explain that evidence with valid evidence IDs.
            Scores are transparent heuristics, not calibrated probabilities.
          </p>
        </div>
        <div className="os-banner-actions">
          <StatusBadge label="Human review required" tone="warning" />
        </div>
      </section>

      <div className="intel-page-body">
        <IntelligencePanel
          apiBase={apiBaseUrl}
          selectedVesselId={selectedVesselId}
          selectedVesselName={selectedVesselName}
        />
      </div>
    </div>
  );
}
