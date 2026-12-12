import type { ReactNode } from 'react';
import './researchNavigation.css';
import {useResearchConnection} from './ResearchConnectionProvider';

const modules = [
  ['overview', 'Overview'],
  ['intake', 'Folder intake'],
  ['datasets', 'Dataset Lab'],
  ['torch', 'PyTorch Lab'],
  ['archive', 'Archive review'],
  ['historical', 'Historical benchmark'],
  ['evidence', 'Evidence fusion'],
  ['presentation', 'Judge demo'],
  ['ships', '3D studio'],
] as const;
export type ResearchView = typeof modules[number][0];

export default function ResearchNavigation({view, status}: {view: ResearchView; status?: ReactNode}) {
  const connection=useResearchConnection();
  const href=(id:ResearchView)=>{const params=new URLSearchParams(location.search);params.set('view',id);return '?'+params.toString();};
  return <header className="research-nav">
    <div className="research-nav-brand"><strong>STARFORGE</strong><span>Offline research workspace</span></div>
    <nav aria-label="Research modules" className="research-nav-links">
      {modules.map(([id, label]) => <a key={id} href={href(id)} aria-current={view === id ? 'page' : undefined}>{label}</a>)}
    </nav>
    {status && <div className="research-nav-status">{status}</div>}
    <div className="research-connection" data-connection={connection.state}><span aria-live="polite">{connection.state==='online'?'Local CPU connected':connection.state==='checking'?'Checking local service':connection.state==='not-local'?'Local service only on port 4176':'Local service offline'}</span>{connection.state!=='not-local'&&<button type="button" disabled={connection.checking} onClick={connection.retry}>Check connection</button>}</div>
  </header>;
}
