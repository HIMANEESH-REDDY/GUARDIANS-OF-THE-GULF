import { StrictMode, lazy, Suspense, useEffect, useState } from 'react';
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

function ResearchRoot({initialView}:{initialView:ResearchView}){
  const [current,setCurrent]=useState(initialView);
  useEffect(()=>{
    const back=()=>{
      const next=new URLSearchParams(window.location.search).get('view');
      if(isResearchView(next))setCurrent(next);
      else window.location.reload();
    };
    window.addEventListener('popstate',back);
    return ()=>window.removeEventListener('popstate',back);
  },[]);
  function navigate(next:ResearchView){
    if(next===current)return;
    window.history.pushState(null,'','?view='+encodeURIComponent(next));
    setCurrent(next);
  }
  const Page=researchPages[current];
  return <ResearchShell view={current} onNavigate={navigate}><Suspense fallback={<ResearchLoading/>}><Page key={current}/></Suspense></ResearchShell>;
}
function Root(){
  if(isResearchView(view))return <ResearchRoot initialView={view}/>;
  return <Suspense fallback={<p>Loading dashboard...</p>}>{view==='ships'?<ShipInspection/>:<App/>}</Suspense>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Root/></StrictMode>);
