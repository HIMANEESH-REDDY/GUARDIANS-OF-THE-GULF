import { StrictMode, lazy, Suspense, useEffect, useState } from 'react';
import type { MouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import ResearchShell, { ResearchLoading, ResearchBoundary } from './components/ResearchShell';
import { isResearchView, type ResearchView } from './data/researchNavigation';
import './styles.css';
import './dashboard.css';

const researchPages = {
  intake: lazy(() => import('./components/FolderIntake')),
  archive: lazy(() => import('./components/HistoricalReview')),
  torch: lazy(() => import('./components/TorchLab')),
  datasets: lazy(() => import('./components/DatasetLab')),
  historical: lazy(() => import('./components/HistoricalBenchmark')),
  presentation: lazy(() => import('./components/JudgePresentation')),
  evidence: lazy(() => import('./components/EvidenceFusion')),
};
const ShipInspection = lazy(() => import('./components/ShipInspection'));
const App = lazy(() => import('./App'));
function readView() { return new URLSearchParams(window.location.search).get('view'); }
const retain = (view: ResearchView) => view === 'datasets' || view === 'torch' || view === 'intake';
function ResearchWorkspace({initial}: {initial: ResearchView}) {
  const [active, setActive] = useState(initial);
  const [visited, setVisited] = useState<ResearchView[]>([initial]);
  function activate(view: ResearchView) {
    setVisited(previous => [...previous.filter(v => v !== view && retain(v)), view]);
    setActive(view);
  }
  useEffect(() => {
    const onPop = () => { const view = readView(); if (isResearchView(view)) activate(view); else window.location.reload(); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  function release(view: ResearchView) {
    if (readView() === view) {
      const url = new URL(location.href);
      url.searchParams.set('view', 'intake');
      history.pushState(null, '', url.href);
      activate('intake');
    }
    setVisited(previous => previous.filter(v => v !== view));
  }
  function navigateTo(view: ResearchView) {
    if (view === active) return;
    history.pushState(null, '', '?view=' + encodeURIComponent(view));
    activate(view);
  }
  function navigate(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element).closest('a[href]');
    if (!(link instanceof HTMLAnchorElement) || link.download || (link.target && link.target !== '_self')) return;
    const url = new URL(link.href);
    const view = url.searchParams.get('view');
    if (url.origin !== location.origin || url.pathname !== location.pathname || !isResearchView(view)) return;
    // Preserve explicit record/query navigation through a normal page load.
    if ([...url.searchParams.keys()].some(key => key !== 'view') || url.hash) return;
    event.preventDefault();
    if (url.href !== location.href) history.pushState(null, '', url.href);
    activate(view);
  }
  return <ResearchShell view={active} onNavigate={navigateTo}>
    <div className="research-workspace" onClick={navigate}>
      {visited.map(view => {
        const Page = researchPages[view];
        return <div key={view} data-research-panel={view} hidden={view !== active} inert={view !== active}>
          <ResearchBoundary><Suspense fallback={<ResearchLoading/>}>{view === 'datasets' ? <researchPages.datasets onRelease={()=>release('datasets')}/> : view === 'torch' ? <researchPages.torch onRelease={()=>release('torch')}/> : <Page/>}</Suspense></ResearchBoundary>
        </div>;
      })}
    </div>
  </ResearchShell>;
}
const initial = readView();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isResearchView(initial) ? <ResearchWorkspace initial={initial}/> : <Suspense fallback={<p>Loading workspace...</p>}>
      {initial === 'ships' ? <ShipInspection/> : <App/>}
    </Suspense>}
  </StrictMode>,
);
