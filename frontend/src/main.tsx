import { StrictMode, lazy, Suspense } from 'react';
const ShipInspection = lazy(() => import('./components/ShipInspection'));
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import './dashboard.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {new URLSearchParams(window.location.search).get('view') === 'ships' ? <Suspense fallback={<p>Loading vessel studio…</p>}><ShipInspection /></Suspense> : <App />}
  </StrictMode>,
);
