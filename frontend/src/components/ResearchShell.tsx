import { Component, useEffect, useState, type ReactNode } from 'react';
import './researchShell.css';

export function ResearchLoading() {
  const [slow,setSlow]=useState(false);
  useEffect(()=>{const timer=window.setTimeout(()=>setSlow(true),1500);return ()=>window.clearTimeout(timer);},[]);
  return <div className="research-shell-state" role="status">
    <span className="research-shell-spinner" aria-hidden="true"/>
    <strong>Loading workspace...</strong>
    {slow&&<p>This view is taking longer than expected. Try reloading if the workspace remains unavailable.</p>}
  </div>;
}
export class ResearchBoundary extends Component<{children:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    return this.state.failed
      ? <div className="research-shell-state" role="alert"><h2>Workspace unavailable</h2><p>This view could not be loaded. Try reloading or choose another research view.</p><button onClick={()=>window.location.reload()}>Reload view</button></div>
      : this.props.children;
  }
}
