import { StrictMode, lazy, Suspense, useEffect, useState } from 'react';
import type { MouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import ResearchConnectionProvider from './components/ResearchConnectionProvider';
import type { ResearchView } from './components/ResearchNavigation';
import { ResearchLoading, ResearchBoundary } from './components/ResearchShell';
import { isResearchView as isOfflineResearchView } from './data/researchNavigation';
import { installIdentityFetch } from './services/auth';
import './styles.css';
import './dashboard.css';

const researchPages = {
  overview: lazy(() => import('./components/ResearchOverview')),
  intake: lazy(() => import('./components/FolderIntake')),
  archive: lazy(() => import('./components/HistoricalReview')),
  torch: lazy(() => import('./components/TorchLab')),
  datasets: lazy(() => import('./components/DatasetLab')),
  historical: lazy(() => import('./components/HistoricalBenchmark')),
  evidence: lazy(() => import('./components/EvidenceFusion')),
  presentation: lazy(() => import('./components/JudgePresentation')),
  ships: lazy(() => import('./components/ShipInspection')),
};
const App = lazy(() => import('./App'));

function isResearchView(view: string | null): view is ResearchView {
  return view !== null && Object.prototype.hasOwnProperty.call(researchPages, view);
}
function readView() { return new URLSearchParams(window.location.search).get('view'); }

function ResearchWorkspace({initial}: {initial: ResearchView}) {
  const [active, setActive] = useState(initial);
  const [visited, setVisited] = useState<ResearchView[]>([initial]);
  function activate(view: ResearchView) {
    setVisited(previous => [...previous.filter(v => v !== view && v !== "archive" && v !== "historical" && v !== "presentation" && v !== "ships" && v !== "overview"), view]);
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
  function navigate(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element).closest('a[href]');
    if (!(link instanceof HTMLAnchorElement) || link.download || (link.target && link.target !== '_self')) return;
    const url = new URL(link.href);
    const view = url.searchParams.get('view');
    if (url.origin !== location.origin || url.pathname !== location.pathname || !isResearchView(view)) return;
    event.preventDefault();
    if (url.href !== location.href) history.pushState(null, '', url.href);
    activate(view);
  }
  return <div className="research-workspace" onClick={navigate}>
    {visited.map(view => {
      const Page = researchPages[view];
      return <div key={view} data-research-panel={view} hidden={view !== active} inert={view !== active}>
        {isOfflineResearchView(view) ? <ResearchBoundary><Suspense fallback={<ResearchLoading/>}>{view === "datasets" ? <researchPages.datasets onRelease={()=>release("datasets")} /> : view === "torch" ? <researchPages.torch onRelease={()=>release("torch")} /> : <Page />}</Suspense></ResearchBoundary> : <Suspense fallback={<p role="status">Loading research module...</p>}><Page/></Suspense>}
      </div>;
    })}
  </div>;
}

installIdentityFetch();

const initial = readView();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isResearchView(initial) ? <ResearchConnectionProvider><ResearchWorkspace initial={initial} /></ResearchConnectionProvider> : <Suspense fallback={<p>Loading workspace...</p>}>
      <App />
    </Suspense>}
  </StrictMode>,
);
