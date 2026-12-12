import type { ReactNode } from 'react';
import './researchNavigation.css';

const modules = [
  ['overview', 'Overview'],
  ['intake', 'Folder intake'],
  ['datasets', 'Dataset Lab'],
  ['torch', 'PyTorch Lab'],
  ['archive', 'Archive review'],
  ['historical', 'Historical benchmark'],
] as const;
export type ResearchView = typeof modules[number][0];

export default function ResearchNavigation({view, status}: {view: ResearchView; status?: ReactNode}) {
  return <header className="research-nav">
    <div className="research-nav-brand"><strong>STARFORGE</strong><span>Offline research workspace</span></div>
    <nav aria-label="Research modules" className="research-nav-links">
      {modules.map(([id, label]) => <a key={id} href={'?view='+id} aria-current={view === id ? 'page' : undefined}>{label}</a>)}
    </nav>
    {status && <div className="research-nav-status">{status}</div>}
  </header>;
}
