import { useEffect, useRef, useState } from 'react';

export default function AcademicReportControls() {
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [draft, setDraft] = useState<{text:string; model:string; elapsed_seconds:number} | null>(null);
  const pending = useRef(false);
  useEffect(() => {
    if (window.location.protocol !== 'http:' || window.location.hostname !== '127.0.0.1') return;
    const controller = new AbortController();
    fetch('/__academic_report/status', { signal: controller.signal, credentials:'same-origin', cache:'no-store' })
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (!controller.signal.aborted) setReady(data?.ready === true && data?.scope === 'fixed-academic-only'); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  async function generate() {
    if (!ready || pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/__academic_report', {
        method:'POST', credentials:'same-origin', cache:'no-store',
        headers:{'Content-Type':'application/json','X-Academic-Report':'1'}, body:'{}',
        signal: AbortSignal.timeout(40000),
      });
      if (!response.ok) throw new Error('Cloud generation unsuccessful');
      const result = await response.json();
      if (typeof result.text !== 'string' || !result.text.trim() || result.text.length > 2000 ||
          result.model !== 'gemma-4-31b-it' || typeof result.elapsed_seconds !== 'number' ||
          !Number.isFinite(result.elapsed_seconds) || result.elapsed_seconds < 0) throw new Error('Invalid response');
      setDraft(result);
      setMessage('Draft generated; verify all claims before use.');
    } catch {
      setMessage('Cloud generation unsuccessful. The saved report remains available. No automatic retry.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return <div>
    <p>Optional cloud drafting sends only fixed archived aggregate metrics, not images, locations, or credentials from the browser. A request may consume API credits.</p>
    {ready ? <button type="button" className="hb-button" disabled={busy} onClick={() => void generate()}>{busy ? 'Generating...' : 'Generate cloud draft'}</button>
      : <p>On-demand generation is available only through the configured local academic report companion.</p>}
    <p aria-live="polite">{message}</p>
    {draft && <div><h3>New cloud draft - unreviewed</h3><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{draft.text}</p><p>{draft.model} | {draft.elapsed_seconds.toFixed(3)} s</p></div>}
  </div>;
}
