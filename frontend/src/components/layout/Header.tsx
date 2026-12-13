import { NAV_ITEMS } from '../../config/navigation';
import { LIVE_AREAS } from '../../data/live';
import { fmtAge } from '../../format';
import type { DataMode, NavSectionId } from '../../types';
import { StatusBadge } from '../ui/StatusBadge';
import { AnalystPanel } from './AnalystPanel';

export type FeedChoice = 'live' | 'demo' | 'backend';

interface HeaderProps {
  section: NavSectionId;
  search: string;
  onSearchChange: (val: string) => void;
  feedChoice: FeedChoice;
  onFeedChoiceChange: (next: FeedChoice) => void;
  backendConfigured: boolean;
  areaKey: string;
  onAreaKeyChange: (next: string) => void;
  mode: DataMode;
  modeLabel: string;
  latestObs?: string;
  nowMs: number;
  sarMode: 'demo' | 'api';
  onSarModeChange: (next: 'demo' | 'api') => void;
  onOpenMobileMenu: () => void;
}

export function Header({
  section,
  search,
  onSearchChange,
  feedChoice,
  onFeedChoiceChange,
  backendConfigured,
  areaKey,
  onAreaKeyChange,
  mode,
  modeLabel,
  latestObs,
  nowMs,
  sarMode,
  onSarModeChange,
  onOpenMobileMenu,
}: HeaderProps) {
  const current = NAV_ITEMS.find((i) => i.id === section) ?? NAV_ITEMS[0];
  const modeTone =
    mode === 'live' ? 'success' : mode === 'offline' ? 'danger' : mode === 'replay' ? 'warning' : 'demo';

  return (
    <header className="os-header">
      <div className="os-header-left">
        <button
          type="button"
          className="os-mobile-menu-btn"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
        >
          ☰
        </button>
        <div>
          <h1 className="os-page-title">{current.label}</h1>
          <p className="os-page-subtitle">{current.description}</p>
        </div>
      </div>

      <div className="os-header-controls">
        <input
          type="search"
          className="os-global-search"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search vessel, MMSI, IMO, detection…"
          aria-label="Global search"
        />

        <label className="os-inline-select" title="Select AIS data feed">
          <span>AIS</span>
          <select
            value={feedChoice}
            onChange={(e) => onFeedChoiceChange(e.target.value as FeedChoice)}
            aria-label="AIS data feed"
          >
            {backendConfigured ? <option value="backend">Backend API (AIS)</option> : null}
            <option value="live">Live AIS (Open Waters)</option>
            <option value="demo">Demo (Synthetic)</option>
          </select>
        </label>

        {feedChoice === 'live' && (
          <label className="os-inline-select" title="Live AIS coverage region">
            <span>Area</span>
            <select
              value={areaKey}
              onChange={(e) => onAreaKeyChange(e.target.value)}
              aria-label="Live coverage area"
            >
              <option value="world">Worldwide</option>
              {LIVE_AREAS.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="os-inline-select" title="Switch SAR detection source">
          <span>SAR</span>
          <select
            value={sarMode}
            onChange={(e) => onSarModeChange(e.target.value as 'demo' | 'api')}
            aria-label="SAR analysis mode"
          >
            <option value="api">Deterministic SAR API (CFAR)</option>
            <option value="demo">Demo Mode (Sample)</option>
          </select>
        </label>

        <AnalystPanel />

        <div className="os-header-status" role="status">
          <StatusBadge label={modeLabel} tone={modeTone} />
          {latestObs ? <span className="os-header-age">{fmtAge(latestObs, nowMs)}</span> : null}
        </div>
      </div>
    </header>
  );
}
