import type { NavSectionId } from '../types';

export interface NavItemConfig {
  id: NavSectionId;
  label: string;
  shortLabel: string;
  description: string;
  enabled: boolean;
}

/**
 * Central navigation registry.
 * A future 'heatmap' (vessel density & dwell-time) route can be activated here
 * by setting enabled: true and wiring its page component.
 */
export const NAV_ITEMS: NavItemConfig[] = [
  {
    id: 'overview',
    label: 'Command Centre',
    shortLabel: 'Overview',
    description: 'Fleet telemetry, recent SAR analyses, and operational review summary',
    enabled: true,
  },
  {
    id: 'ais',
    label: 'AIS Monitoring',
    shortLabel: 'AIS',
    description: 'Live/backend/demo vessel tracking, behavioral ML scoring, and track replay',
    enabled: true,
  },
  {
    id: 'sar',
    label: 'SAR Image Analysis',
    shortLabel: 'SAR',
    description: 'Satellite radar imagery upload, preview, and vessel detection inspection',
    enabled: true,
  },
  {
    id: 'correlation',
    label: 'AIS–SAR Correlation',
    shortLabel: 'Correlation',
    description: 'Spatial-temporal comparison between SAR detections and AIS reports',
    enabled: true,
  },
  {
    id: 'alerts',
    label: 'Alerts & Investigation',
    shortLabel: 'Alerts',
    description: 'Human-in-the-loop review workflow, analyst notes, and draft reporting',
    enabled: true,
  },
  {
    id: 'heatmap',
    label: 'Vessel Density & Dwell',
    shortLabel: 'Heatmap',
    description: 'Planned spatial density & dwell-time layer (reserved for future release)',
    enabled: false,
  },
];
