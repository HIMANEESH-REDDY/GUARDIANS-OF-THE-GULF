import { Component, type ReactNode } from 'react';
import { researchViews, researchHref, type ResearchView } from '../data/researchNavigation';
import './researchShell.css';

export function ResearchLoading() {
  return <div className="research-shell-state" role="status"><span className="research-shell-spinner" aria-hidden="true"/>Loading workspace...</div>;
}
class ResearchBoundary extends Component<{children:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    return this.state.failed
      ? <div className="research-shell-state" role="alert"><h2>Workspace unavailable</h2><p>This view could not be loaded. Try reloading or choose another research view.</p><button onClick={()=>window.location.reload()}>Reload view</button></div>
      : this.props.children;
  }
}
export default function ResearchShell({view,children}:{view:ResearchView;children:ReactNode}){
  const current=researchViews.find(item=>item.id===view)!;
  return <div className="research-shell">
    <header className="research-shell-header">
      <div className="research-shell-brand"><span className="research-shell-mark" aria-hidden="true">S</span><div><strong>STARFORGE</strong><small>Research workspace</small></div></div>
      <div className="research-shell-context"><span>{current.group}</span><strong>{current.label}</strong></div>
      <span className="research-shell-scope">Offline research</span>
    </header>
    <nav className="research-shell-nav" aria-label="Research workspace navigation">
      {researchViews.map(item=><a key={item.id} href={researchHref(item.id)} aria-current={item.id===view?'page':undefined}>{item.label}</a>)}
    </nav>
    <div className="research-shell-body"><ResearchBoundary key={view}>{children}</ResearchBoundary></div>
  </div>;
}
