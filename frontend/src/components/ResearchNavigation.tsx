import type { ReactNode } from 'react';
import type { ResearchView } from '../data/researchNavigation';
export type { ResearchView } from '../data/researchNavigation';

// Navigation lives in ResearchShell; module-specific status remains visible.
export default function ResearchNavigation({status}: {view: ResearchView; status?: ReactNode}) {
  return status ? <div className="research-module-status">{status}</div> : null;
}
