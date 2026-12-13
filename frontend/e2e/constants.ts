import type { NavSectionId } from '../src/types';

export interface NavSection {
  id: NavSectionId;
  label: RegExp;
  h1: RegExp;
}

/** Enabled sections from src/config/navigation.ts, in sidebar order. */
export const NAV_SECTIONS: NavSection[] = [
  { id: 'overview', label: /Command Centre/i, h1: /Command Centre/i },
  { id: 'ais', label: /AIS Monitoring/i, h1: /AIS Monitoring/i },
  { id: 'sar', label: /SAR Image Analysis/i, h1: /SAR Image Analysis/i },
  { id: 'quality', label: /SAR Quality Lab/i, h1: /SAR Quality Lab/i },
  { id: 'correlation', label: /AIS[–-]SAR Correlation/i, h1: /AIS[–-]SAR Correlation/i },
  { id: 'intelligence', label: /Intelligence Reasoning/i, h1: /Intelligence Reasoning/i },
  { id: 'alerts', label: /Alerts & Investigation/i, h1: /Alerts & Investigation/i },
];

export const RESEARCH_VIEWS = [
  'overview',
  'intake',
  'archive',
  'torch',
  'datasets',
  'historical',
  'evidence',
  'presentation',
  'ships',
] as const;

export function sectionUrl(id: NavSectionId): string {
  return id === 'overview' ? '/' : `/?section=${id}`;
}

export function expectedSearch(id: NavSectionId): string {
  return id === 'overview' ? '' : `?section=${id}`;
}
