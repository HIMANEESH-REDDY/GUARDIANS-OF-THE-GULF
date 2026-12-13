import type { ReactNode } from 'react';
import './researchNavigation.css';
import {useResearchConnection} from './ResearchConnectionProvider';

const groups = [
  {label: 'Research', items: [['overview', 'Overview'], ['archive', 'Archive review'], ['historical', 'Benchmark'], ['evidence', 'Evidence fusion']]},
  {label: 'Experiment', items: [['intake', 'Folder intake'], ['datasets', 'Dataset Lab'], ['torch', 'PyTorch Lab']]},
  {label: 'Present', items: [['presentation', 'Judge demo'], ['ships', '3D studio']]},
] as const;
export type ResearchView = typeof groups[number]['items'][number][0];

export default function ResearchNavigation({view, status}: {view: ResearchView; status?: ReactNode}) {
  const connection=useResearchConnection();
  const href=(id:ResearchView)=>{const params=new URLSearchParams(location.search);params.set('view',id);return '?'+params.toString();};
  return <header className="research-nav">
    <div className="research-nav-brand">
      <span className="research-brand-symbol" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="16" cy="16" r="11"/><path d="M16 1v8m0 14v8M1 16h8m14 0h8m-3-12L13 13l-4 10 10-4 4-10Z"/></svg></span>
      <div><strong>STARFORGE</strong><span>Maritime research</span></div>
    </div>
    <nav aria-label="Research modules" className="research-nav-links">
      {groups.map(group=><div className="research-nav-group" key={group.label}>
        <span className="research-nav-group-label">{group.label}</span>
        <div className="research-nav-group-items">{group.items.map(([id,label])=><a key={id} href={href(id)} aria-current={view===id?'page':undefined}>{label}</a>)}</div>
      </div>)}
    </nav>
    <div className="research-nav-meta">
      {status && <div className="research-nav-status">{status}</div>}
      <div className="research-connection" data-connection={connection.state}><span aria-live="polite">{connection.state==='online'?'Local CPU connected':connection.state==='checking'?'Checking local service':connection.state==='not-local'?'Local service only on port 4176':'Local service offline'}</span>{connection.state!=='not-local'&&<button type="button" disabled={connection.checking} onClick={connection.retry}>Check connection</button>}</div>
    </div>
  </header>;
}
