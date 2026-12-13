import { useState } from 'react';
import { loadIdentity, saveIdentity } from '../../services/auth';

/** Compact operator identity/key editor for the optional API-key layer. */
export function AnalystPanel() {
  const [open, setOpen] = useState(false);
  const [identity, setIdentity] = useState(loadIdentity);
  const [saved, setSaved] = useState(false);

  const label = identity.name || 'local-analyst';

  function persist() {
    saveIdentity(identity);
    setSaved(true);
    setOpen(false);
    window.setTimeout(() => setSaved(false), 2500);
  }

  function clear() {
    const empty = { name: '', apiKey: '' };
    setIdentity(empty);
    saveIdentity(empty);
    setSaved(true);
    setOpen(false);
    window.setTimeout(() => setSaved(false), 2500);
  }

  return (
    <div className="os-analyst">
      <button
        type="button"
        className="os-btn-ghost os-analyst-btn"
        aria-expanded={open}
        aria-controls="os-analyst-panel"
        onClick={() => setOpen((value) => !value)}
        title="Set analyst name and optional API key"
      >
        Analyst: {label}
        {identity.apiKey ? ' · key set' : ''}
      </button>
      {open ? (
        <div id="os-analyst-panel" className="os-analyst-panel" role="group" aria-label="Analyst identity">
          <label>
            <span>Display name</span>
            <input
              type="text"
              value={identity.name}
              maxLength={40}
              placeholder="e.g. A. Analyst"
              onChange={(event) => setIdentity({ ...identity, name: event.target.value })}
            />
          </label>
          <label>
            <span>API key (optional)</span>
            <input
              type="password"
              value={identity.apiKey}
              autoComplete="off"
              placeholder="Only needed when auth is enforced"
              onChange={(event) => setIdentity({ ...identity, apiKey: event.target.value })}
            />
          </label>
          <div className="os-analyst-actions">
            <button type="button" className="os-btn-primary" onClick={persist}>
              Save identity
            </button>
            <button type="button" className="os-btn-ghost" onClick={clear}>
              Clear
            </button>
          </div>
          <p className="os-analyst-note">
            Stored in this browser only. The name is written to the review audit trail; the key is
            required only when the backend has <code>STARFORGE_AUTH_REQUIRED=true</code>.
          </p>
        </div>
      ) : null}
      {saved ? (
        <span className="os-analyst-saved" role="status">
          Saved
        </span>
      ) : null}
    </div>
  );
}
