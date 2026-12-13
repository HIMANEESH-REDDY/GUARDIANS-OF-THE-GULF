import { NAV_ITEMS } from '../../config/navigation';
import type { NavSectionId } from '../../types';

interface SidebarProps {
  active: NavSectionId;
  onSelect: (id: NavSectionId) => void;
  openMobile: boolean;
  onCloseMobile: () => void;
  openAlertsCount: number;
  sarDetectionsCount: number;
  feedModeLabel: string;
  sarMode: 'demo' | 'api';
}

const ICONS: Record<NavSectionId, string> = {
  overview: 'M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z',
  ais: 'M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z',
  sar: 'M4 5h16v14H4V5zm3 3v8h10V8H7zm2 2h3v3H9v-3z',
  quality: 'M12 2 4 5v6c0 5.2 3.4 9.4 8 11 4.6-1.6 8-5.8 8-11V5l-8-3zm-1 13-3-3 1.4-1.4L11 12.2l3.6-3.6L16 10l-5 5z',
  correlation: 'M7 7h4v4H7V7zm6 6h4v4h-4v-4zM11 9h4v2h-4V9zm-2 4h4v2H9v-2z',
  intelligence: 'M12 2a4 4 0 0 1 4 4c2.2.6 4 2.6 4 5 0 1.5-.7 2.9-1.8 3.8.5.7.8 1.5.8 2.4a4 4 0 0 1-4 4 4 4 0 0 1-3-1.4A4 4 0 0 1 9 21.2a4 4 0 0 1-4-4c0-.9.3-1.7.8-2.4A4.8 4.8 0 0 1 4 11c0-2.4 1.8-4.4 4-5a4 4 0 0 1 4-4zm0 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm-3 8a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm6 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  alerts: 'M12 2a9 9 0 0 0-9 9v5l-2 2v1h22v-1l-2-2v-5a9 9 0 0 0-9-9zm0 20a3 3 0 0 0 3-3H9a3 3 0 0 0 3 3z',
  heatmap: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2z',
};

export function Sidebar({
  active,
  onSelect,
  openMobile,
  onCloseMobile,
  openAlertsCount,
  sarDetectionsCount,
  feedModeLabel,
  sarMode,
}: SidebarProps) {
  const activeNavItems = NAV_ITEMS.filter((item) => item.enabled);

  return (
    <>
      {openMobile ? <div className="os-sidebar-backdrop" onClick={onCloseMobile} aria-hidden="true" /> : null}
      <aside className={`os-sidebar ${openMobile ? 'is-open' : ''}`} aria-label="Primary navigation">
        <div className="os-sidebar-brand">
          <div className="os-brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 3v3m0 12v3M3 12h3m12 0h3" />
              <circle cx="12" cy="12" r="2.5" fill="currentColor" />
            </svg>
          </div>
          <div>
            <strong>STARFORGE</strong>
            <span>Maritime Evidence Intelligence</span>
          </div>
        </div>

        <nav className="os-nav-list">
          {activeNavItems.map((item) => {
            const isActive = item.id === active;
            const badge =
              item.id === 'alerts' && openAlertsCount > 0
                ? openAlertsCount
                : item.id === 'sar' && sarDetectionsCount > 0
                  ? sarDetectionsCount
                  : null;
            return (
              <button
                key={item.id}
                type="button"
                className={`os-nav-item ${isActive ? 'is-active' : ''}`}
                onClick={() => {
                  onSelect(item.id);
                  onCloseMobile();
                }}
                aria-current={isActive ? 'page' : undefined}
              >
                <svg viewBox="0 0 24 24" fill="currentColor" className="os-nav-icon" aria-hidden="true">
                  <path d={ICONS[item.id]} />
                </svg>
                <span className="os-nav-label">{item.label}</span>
                {badge !== null ? <span className="os-nav-badge">{badge}</span> : null}
              </button>
            );
          })}
        </nav>

        <div className="os-sidebar-footer">
          <div className="os-source-card">
            <span className="os-source-kicker">SYSTEM SOURCES</span>
            <div>
              <small>AIS Feed</small>
              <strong>{feedModeLabel}</strong>
            </div>
            <div>
              <small>SAR Detection</small>
              <strong>{sarMode === 'demo' ? 'DEMO MODE (Sample)' : 'ADAPTIVE CFAR API'}</strong>
            </div>
            <p className="os-source-note">
              SAR analyses use uploaded archival scenes, not continuous satellite streaming.
            </p>
          </div>
        </div>
      </aside>
    </>
  );
}
