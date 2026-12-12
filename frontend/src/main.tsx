import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import ResearchShell, { ResearchLoading } from './components/ResearchShell';
import { isResearchView, type ResearchView } from './data/researchNavigation';
import './styles.css';
import './dashboard.css';

const researchPages = {
  presentation: lazy(() => import('./components/JudgePresentation')),
  intake: lazy(() => import('./components/FolderIntake')),
  archive: lazy(() => import('./components/HistoricalReview')),
  torch: lazy(() => import('./components/TorchLab')),
  datasets: lazy(() => import('./components/DatasetLab')),
  evidence: lazy(() => import('./components/EvidenceFusion')),
  historical: lazy(() => import('./components/HistoricalBenchmark')),
} satisfies Record<ResearchView, ReturnType<typeof lazy>>;
const ShipInspection = lazy(() => import('./components/ShipInspection'));
const App = lazy(() => import('./App'));
const view = new URLSearchParams(window.location.search).get('view');

function Root(){
  if(isResearchView(view)){
    const Page=researchPages[view];
    return <ResearchShell view={view}><Suspense fallback={<ResearchLoading/>}><Page/></Suspense></ResearchShell>;
  }
  return <Suspense fallback={<p>Loading dashboard...</p>}>{view==='ships'?<ShipInspection/>:<App/>}</Suspense>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Root/></StrictMode>);
