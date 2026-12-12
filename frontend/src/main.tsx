import { StrictMode, lazy, Suspense } from 'react';
const ShipInspection = lazy(() => import('./components/ShipInspection'));
const HistoricalBenchmark = lazy(() => import('./components/HistoricalBenchmark'));
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import './dashboard.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {new URLSearchParams(window.location.search).get('view') === 'historical' ? <Suspense fallback={<p>Loading historical benchmark…</p>}><HistoricalBenchmark /></Suspense> : new URLSearchParams(window.location.search).get('view') === 'ships' ? <Suspense fallback={<p>Loading vessel studio…</p>}><ShipInspection /></Suspense> : <App />}
  </StrictMode>,
);
