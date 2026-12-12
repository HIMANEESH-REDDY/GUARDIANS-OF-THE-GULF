import { StrictMode, lazy, Suspense } from 'react';
const FolderIntake = lazy(() => import('./components/FolderIntake'));
const HistoricalReview = lazy(() => import('./components/HistoricalReview'));
const TorchLab = lazy(() => import('./components/TorchLab'));
const DatasetLab = lazy(() => import('./components/DatasetLab'));
const ShipInspection = lazy(() => import('./components/ShipInspection'));
const JudgePresentation = lazy(() => import('./components/JudgePresentation'));
const EvidenceFusion = lazy(() => import('./components/EvidenceFusion'));
const HistoricalBenchmark = lazy(() => import('./components/HistoricalBenchmark'));
import { createRoot } from 'react-dom/client';
const App = lazy(() => import('./App'));
import './styles.css';
import './dashboard.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {new URLSearchParams(window.location.search).get('view') === 'presentation' ? <Suspense fallback={<p>Loading historical briefing...</p>}><JudgePresentation /></Suspense> : new URLSearchParams(window.location.search).get('view') === 'intake' ? <Suspense fallback={<p>Loading intake...</p>}><FolderIntake /></Suspense> : new URLSearchParams(window.location.search).get('view') === 'archive' ? <Suspense fallback={<p>Loading archive review...</p>}><HistoricalReview /></Suspense> : new URLSearchParams(window.location.search).get('view') === 'torch' ? <Suspense fallback={<p>Loading PyTorch Lab...</p>}><TorchLab /></Suspense> : new URLSearchParams(window.location.search).get('view') === 'datasets' ? <Suspense fallback={<p>Loading Dataset Lab...</p>}><DatasetLab /></Suspense> : new URLSearchParams(window.location.search).get('view') === 'evidence' ? <Suspense fallback={<p>Loading archive review...</p>}><EvidenceFusion /></Suspense> : new URLSearchParams(window.location.search).get('view') === 'historical' ? <Suspense fallback={<p>Loading historical benchmark…</p>}><HistoricalBenchmark /></Suspense> : new URLSearchParams(window.location.search).get('view') === 'ships' ? <Suspense fallback={<p>Loading vessel studio…</p>}><ShipInspection /></Suspense> : <Suspense fallback={<p>Loading dashboard...</p>}><App /></Suspense>}
  </StrictMode>,
);
