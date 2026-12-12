import { useEffect, useMemo, useRef, useState } from 'react';
import { type ModelStatus } from './three/vesselModelPlan';
import GlobeScene, { type HoverInfo, type ViewRequest } from './three/GlobeScene';
import Map2D from './components/Map2D';
import { lazy, Suspense } from 'react';
const CoastalMap=lazy(()=>import('./components/CoastalMap'));
const PhotorealisticMap=lazy(()=>import('./components/PhotorealisticMap'));
import { AlertsPanel, buildReportJson, buildReportText, FleetPanel, VesselDetail, type FleetStats } from './components/Panels';
import { ApiMaritimeAdapter, DemoMaritimeAdapter, mergeObservations } from './data/adapter';
import { retryDelay } from './data/feedHealth';
import { LIVE_AREAS, OpenWatersAdapter } from './data/live';
import { fetchMarineConditions, type MarineConditions } from './data/marine';
import { freshnessOf, fmtAge, fmtUtc } from './format';
import { lerpLatLon } from './geo';
import type { DataMode, DisplayVessel, FeedStatus, Layers, MaritimeSnapshot, Quality, ReviewItem, VesselObservation } from './types';

type RightTab = 'vessel' | 'alerts' | 'report';

function displayAt(obs: VesselObservation, track: MaritimeSnapshot['tracks'][string] | undefined, replayMs: number | null): DisplayVessel {
  if (replayMs === null || !track || track.length === 0) {
    return { obs, latitude: obs.latitude, longitude: obs.longitude, interpolated: false };
  }
  if (replayMs <= Date.parse(track[0].observedAt)) {
    return { obs: { ...obs, observedAt: track[0].observedAt }, latitude: track[0].latitude, longitude: track[0].longitude, interpolated: true };
  }
  const last = track[track.length - 1];
  if (replayMs >= Date.parse(last.observedAt)) {
    return { obs: { ...obs, observedAt: last.observedAt }, latitude: last.latitude, longitude: last.longitude, interpolated: false };
  }
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1];
    const b = track[i];
    const ta = Date.parse(a.observedAt);
    const tb = Date.parse(b.observedAt);
    if (replayMs >= ta && replayMs <= tb) {
      if (b.gapBefore) {
        // Inside an unheard gap: stay at the last observed point, never interpolate across it.
        return { obs: { ...obs, observedAt: a.observedAt }, latitude: a.latitude, longitude: a.longitude, interpolated: false };
      }
      const t = tb === ta ? 0 : (replayMs - ta) / (tb - ta);
      const [lat, lon] = lerpLatLon(a.latitude, a.longitude, b.latitude, b.longitude, t);
      return { obs: { ...obs, observedAt: a.observedAt }, latitude: lat, longitude: lon, interpolated: t > 0 && t < 1 };
    }
  }
  return { obs, latitude: obs.latitude, longitude: obs.longitude, interpolated: false };
}

function download(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

type FeedChoice = 'live' | 'demo' | 'backend';

export default function App() {
  const backendUrl = (import.meta.env.VITE_MARITIME_API_URL as string | undefined)?.trim() || '';
  const [feedChoice, setFeedChoice] = useState<FeedChoice>(() => {
    const param = new URLSearchParams(window.location.search).get('feed');
    if (param === 'demo') return 'demo';
    if (param === 'live') return 'live';
    if (backendUrl) return 'backend';
    return 'live';
  });
  const [areaKey, setAreaKey] = useState('sri-lanka');
  const area = LIVE_AREAS.find((a) => a.key === areaKey) ?? LIVE_AREAS[0];
  const areaLabel = areaKey === 'world' ? 'Worldwide · major shipping areas' : area.label;
  const adapter = useMemo<import('./types').MaritimeAdapter>(
    () =>
      feedChoice === 'live'
        ? areaKey === 'world'
          ? new OpenWatersAdapter(null, true)
          : new OpenWatersAdapter(area.bbox)
        : feedChoice === 'backend' && backendUrl
          ? new ApiMaritimeAdapter(backendUrl)
          : new DemoMaritimeAdapter(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [feedChoice, areaKey],
  );
  const [snapshot, setSnapshot] = useState<MaritimeSnapshot | null>(null);
  const [status, setStatus] = useState<FeedStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadNonce, setLoadNonce] = useState(0);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<RightTab>('vessel');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [freshFilter, setFreshFilter] = useState('all');
  const [watchOnly, setWatchOnly] = useState(false);
  const [watchlist, setWatchlist] = useState<Set<string>>(new Set());
  const [layers, setLayers] = useState<Layers>({ labels: true, tracks: true, wakes: false, clusters: true });
  const [quality, setQuality] = useState<Quality>('high');
  const [reducedMotion, setReducedMotion] = useState(false);
  const [use2D, setUse2D] = useState(false);
  const [coastal,setCoastal]=useState(() => new URLSearchParams(window.location.search).get('feed') !== 'demo');
  const [mapOnly,setMapOnly]=useState(false);
  const [photo,setPhoto]=useState(false);
  const [webglNote, setWebglNote] = useState(false);
  const [follow, setFollow] = useState(false);
  const [viewRequest, setViewRequest] = useState<ViewRequest | null>(null);
  const [stressCount, setStressCount] = useState(0);
  const [fps, setFps] = useState(0);
  const [modelStatus,setModelStatus]=useState<ModelStatus|null>(null);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [marine, setMarine] = useState<{ status: 'loading' | 'ok' | 'error'; data?: MarineConditions } | null>(null);

  const [offlineSim, setOfflineSim] = useState(false);
  const [replayMs, setReplayMs] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(300);

  const [leftOpen, setLeftOpen] = useState(() => window.innerWidth > 900);
  const [rightOpen, setRightOpen] = useState(() => window.innerWidth > 900);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [copyMsg, setCopyMsg] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const hoverTimeout = useRef<number | undefined>(undefined);

  useEffect(() => {
    const iv = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(iv);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const abort = new AbortController();
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    setLoading(true);
    setLoadError(null);
    setSnapshot(null);
    setStatus(null);
    setSelectedId(null);
    setReplayMs(null);
    setPlaying(false);
    trackFetchedFor.current.clear();
    const attempt = async () => {
      if (cancelled) return;
      try {
        const snap = await adapter.getSnapshot(abort.signal);
        if (cancelled) return;
        const st = await adapter.getStatus();
        if (cancelled) return;
        setSnapshot(snap);
        setStatus(st);
        setLoadError(null);
        setSelectedId((cur) =>
          cur && snap.vessels.some((v) => v.id === cur)
            ? cur
            : (snap.vessels.find((v) => v.name === 'SILK ROUTE')?.id ??
              snap.vessels.find((v) => v.name && (v.speedKnots ?? 0) > 2)?.id ??
              snap.vessels.find((v) => v.name)?.id ??
              snap.vessels[0]?.id ??
              null),
        );
      } catch (e) {
        if (!cancelled) {
          setLoadError(e instanceof Error ? e.message : 'Feed unavailable');
          if (feedChoice !== 'demo') retryTimer = setTimeout(attempt, retryDelay(++failures));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void attempt();
    return () => {
      cancelled = true; abort.abort(); if (retryTimer) clearTimeout(retryTimer);
    };
  }, [adapter, loadNonce, feedChoice]);

  // Optional live updates (API adapter only). Demo adapter has no subscribe — mode stays explicitly DEMO.
  useEffect(() => {
    if (!adapter.subscribe || loading || loadError || offlineSim) return;
    const unsub = adapter.subscribe((v) => {
      setSnapshot((s) => (s ? { ...s, vessels: mergeObservations(s.vessels, [v]), latestObservedAt: !s.latestObservedAt || Date.parse(v.observedAt)>Date.parse(s.latestObservedAt) ? v.observedAt : s.latestObservedAt } : s));
    });
    return unsub;
  }, [adapter, loading, loadError, offlineSim]);

  useEffect(() => {
    if (loading || loadError || offlineSim || feedChoice === 'demo') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try { const st = await adapter.getStatus(); if (!cancelled) setStatus(st); }
      catch { if (!cancelled) setStatus({mode:'offline',source:'AIS feed',message:'Status request failed'}); }
      if (!cancelled) timer = setTimeout(check, 5000);
    };
    void check();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [adapter, loading, loadError, offlineSim, feedChoice]);

  const baseMode: 'demo' | 'live' = feedChoice === 'demo' || status?.mode === 'demo' ? 'demo' : 'live';
  const latestObs = snapshot?.latestObservedAt ?? status?.latestObservedAt;
  const replay = replayMs !== null;
  const mode: DataMode = offlineSim || loading || !!loadError || status?.mode==='offline' ? 'offline' : replay ? 'replay' : baseMode;
  const refMs = replay ? replayMs : nowMs;

  const range = useMemo(() => {
    if (!snapshot) return null;
    let min = Infinity;
    let max = -Infinity;
    for (const pts of Object.values(snapshot.tracks)) {
      for (const p of pts) {
        const t = Date.parse(p.observedAt);
        if (t < min) min = t;
        if (t > max) max = t;
      }
    }
    return Number.isFinite(min) ? { min, max } : null;
  }, [snapshot]);

  // Playback advancement (visual interpolation between observed reports only).
  useEffect(() => {
    if (!playing || replayMs === null || !range) return;
    const iv = window.setInterval(() => {
      setReplayMs((t) => {
        if (t === null) return t;
        const next = t + speed * 120;
        if (next >= range.max) {
          setPlaying(false);
          return range.max;
        }
        return next;
      });
    }, 120);
    return () => window.clearInterval(iv);
  }, [playing, replayMs !== null, speed, range?.max]); // eslint-disable-line react-hooks/exhaustive-deps

  const displayVessels = useMemo<DisplayVessel[]>(() => {
    if (!snapshot) return [];
    return snapshot.vessels.map((v) => displayAt(v, snapshot.tracks[v.id], replay ? replayMs : null));
  }, [snapshot, replayMs]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return displayVessels.filter((v) => {
      const o = v.obs;
      if (q && !`${o.name ?? ''} ${o.id} ${o.mmsi ?? ''} ${o.imo ?? ''}`.toLowerCase().includes(q)) return false;
      if (typeFilter !== 'all' && o.category !== typeFilter) return false;
      if (freshFilter !== 'all' && freshnessOf(o.observedAt, refMs) !== freshFilter) return false;
      if (watchOnly && !watchlist.has(o.id)) return false;
      return true;
    });
  }, [displayVessels, search, typeFilter, freshFilter, watchOnly, watchlist, refMs]);

  const stats: FleetStats = useMemo(() => {
    const openReviews = (snapshot?.reviews ?? []).filter((r) => r.status === 'new' || r.status === 'reviewing').length;
    return {
      total: displayVessels.length,
      fresh: displayVessels.filter((v) => freshnessOf(v.obs.observedAt, refMs) === 'fresh').length,
      stale: displayVessels.filter((v) => freshnessOf(v.obs.observedAt, refMs) === 'stale').length,
      unknownStatus: displayVessels.filter((v) => v.obs.category === 'unknown' || freshnessOf(v.obs.observedAt, refMs) === 'unknown').length,
      openReviews,
    };
  }, [displayVessels, snapshot, refMs]);

  const selectedDisplay = displayVessels.find((v) => v.obs.id === selectedId) ?? null;

  // Live track fetch on first selection (demo tracks ship in the snapshot).
  const trackFetchedFor = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!selectedId || !adapter.getTrack) return;
    const key = `${feedChoice}:${areaKey}:${selectedId}`;
    if (trackFetchedFor.current.has(key)) return;
    trackFetchedFor.current.add(key);
    let cancelled = false;
    adapter
      .getTrack(selectedId)
      .then((pts) => {
        if (!cancelled && pts.length > 0) {
          setSnapshot((s) => (s ? { ...s, tracks: { ...s.tracks, [selectedId]: pts } } : s));
        }
      })
      .catch(() => {
        /* track unavailable: detail panel shows the snapshot's track state honestly */
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, adapter]);

  // Real marine forecast at the selected vessel's reported position (Open-Meteo, labeled in UI).
  const marineKeyLat = selectedDisplay ? Math.round(selectedDisplay.latitude * 2) : 0;
  const marineKeyLon = selectedDisplay ? Math.round(selectedDisplay.longitude * 2) : 0;
  useEffect(() => {
    if (!selectedDisplay) {
      setMarine(null);
      return;
    }
    let cancelled = false;
    setMarine({ status: 'loading' });
    fetchMarineConditions(selectedDisplay.latitude, selectedDisplay.longitude, refMs)
      .then((d) => {
        if (!cancelled) setMarine({ status: 'ok', data: d });
      })
      .catch(() => {
        if (!cancelled) setMarine({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, marineKeyLat, marineKeyLon, replay]);
  const vesselsById = useMemo(() => new Map((snapshot?.vessels ?? []).map((v) => [v.id, v])), [snapshot]);
  const linkedReviews = useMemo(
    () => (snapshot?.reviews ?? []).filter((r) => r.vesselId === selectedId),
    [snapshot, selectedId],
  );

  const modeLabel = offlineSim
    ? 'OFFLINE (simulated outage — last data preserved)'
    : replay
      ? `REPLAY${baseMode === 'demo' ? ' · DEMO data' : ''}`
      : baseMode === 'demo'
        ? 'DEMO'
        : loading ? 'CONNECTING' : loadError ? 'UNAVAILABLE' : status?.mode==='offline' ? 'OFFLINE · RETRYING' : !latestObs ? 'AIS · NO OBSERVATIONS' : freshnessOf(latestObs,nowMs)==='fresh' ? 'AIS · RECENT OBSERVATIONS' : 'AIS · DELAYED / UNKNOWN';

  const flyTo = (id: string) => setViewRequest({ view: 'vessel', vesselId: id, nonce: Date.now() });
  const selectVessel = (id: string | null, fly = false) => {
    setSelectedId(id);
    if (id) {
      setRightTab('vessel');
      if (fly && (!use2D || coastal)) flyTo(id);
    }
    setHover(null);
  };
  const selectFromList = (id: string) => {
    selectVessel(id, true);
    if (!window.matchMedia('(min-width: 901px)').matches) setRightOpen(true);
  };

  const [scoringVesselId, setScoringVesselId] = useState<string | null>(null);
  const updateReview = (id: string, patch: Partial<ReviewItem>) => {
    setSnapshot((s) => (s ? { ...s, reviews: s.reviews.map((r) => (r.id === id ? { ...r, ...patch } : r)) } : s));
    if (adapter.updateReview) {
      void adapter
        .updateReview(id, { status: patch.status, notes: patch.notes })
        .then((saved) => {
          setSnapshot((s) => (s ? { ...s, reviews: s.reviews.map((r) => (r.id === id ? saved : r)) } : s));
        })
        .catch(() => {
          /* preserve optimistic local state if backend request fails */
        });
    }
  };
  const scoreVesselById = async (id: string) => {
    if (!adapter.scoreVessel) return;
    setScoringVesselId(id);
    try {
      const mlPrediction = await adapter.scoreVessel(id);
      setSnapshot((s) =>
        s
          ? {
              ...s,
              vessels: s.vessels.map((v) => (v.id === id ? { ...v, mlPrediction } : v)),
            }
          : s,
      );
    } finally {
      setScoringVesselId((cur) => (cur === id ? null : cur));
    }
  };

  const toggleWatch = (id: string) =>
    setWatchlist((w) => {
      const n = new Set(w);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const reportArgs = {
    vessel: selectedDisplay?.obs ?? null,
    display: selectedDisplay,
    reviews: linkedReviews,
    refMs,
    modeLabel,
    replayTime: replay ? new Date(replayMs).toISOString() : null,
  };
  const reportText = useMemo(() => buildReportText(reportArgs), [selectedId, snapshot, refMs, replayMs]); // eslint-disable-line react-hooks/exhaustive-deps
  const reportJson = useMemo(() => buildReportJson(reportArgs), [selectedId, snapshot, refMs, replayMs]); // eslint-disable-line react-hooks/exhaustive-deps

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(reportText);
      setCopyMsg('Copied to clipboard locally. Nothing was sent anywhere.');
    } catch {
      setCopyMsg('Clipboard unavailable in this browser — use Download instead. Nothing was sent.');
    }
    window.setTimeout(() => setCopyMsg(''), 4000);
  };

  useEffect(() => {
    if (!reportOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setReportOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [reportOpen]);

  return (
    <div className={`app${mapOnly ? " map-only" : ""}`}>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5 5-2Z"/><path d="M12 1v2m0 18v2M1 12h2m18 0h2"/></svg></span>
          <div>
            <strong>STARFORGE</strong>
            <span className="brand-sub">Guardians of the Gulf · Maritime Intelligence</span>
          </div>
        </div>
        <label className="search">
          <span className="sr-only">Search vessels by name, ID, MMSI or IMO</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search vessel, MMSI, IMO…"
            aria-label="Search vessels"
          />
        </label>
        <div className="top-actions">
          <button type="button" className="ghost" onClick={()=>{window.location.href="?view=datasets";}}>Dataset Lab</button>
          <button type="button" className="ghost" onClick={() => { const params = new URLSearchParams(window.location.search); params.set('view', 'historical'); window.location.search = params.toString(); }}>Historical benchmark</button>
          <span className={`feed-pill mode-${loading ? "offline" : mode}`} role="status" aria-label={`Feed state: ${modeLabel}`}>
            <span className="dot" aria-hidden />
            {modeLabel}
            {latestObs && !replay ? <span className="muted">· latest {fmtAge(latestObs, nowMs)}</span> : null}
          </span>
          <button type="button" className="ghost" onClick={()=>{setPhoto(false);setMapOnly(v=>!v);}} aria-pressed={mapOnly}>{mapOnly?"Dashboard":"Map only"}</button>
          <button type="button" className="ghost" onClick={()=>{setPhoto(false);setCoastal(true);setUse2D(false);}} aria-pressed={coastal&&!photo}>Satellite</button>
          <button type="button" className="ghost" onClick={()=>{setPhoto(v=>!v);setMapOnly(true);}} aria-pressed={photo}>3D photo tiles</button>
          <button type="button" className="ghost" onClick={() => {setPhoto(false);setCoastal(false);setUse2D((u) => !u);}} aria-pressed={use2D}>
            {use2D ? '3D globe' : '2D map'}
          </button>
          <button type="button" className="ghost only-mobile" onClick={() => { setLeftOpen((v) => !v); setRightOpen(false); }} aria-expanded={leftOpen}>Fleet</button>
          <button type="button" className="ghost only-mobile" onClick={() => { setRightOpen((v) => !v); setLeftOpen(false); }} aria-expanded={rightOpen}>Details</button>
          <button type="button" className="ghost" onClick={() => setSettingsOpen((v) => !v)} aria-expanded={settingsOpen} aria-haspopup="true">Settings</button>
        </div>
        {settingsOpen && (
          <div className="settings-pop" role="dialog" aria-label="Settings">
            <label className="field">Data feed
              <select
                value={feedChoice}
                onChange={(e) => {
                  setFeedChoice(e.target.value as FeedChoice);
                  setReplayMs(null);
                  setPlaying(false);
                }}
                aria-label="Data feed"
              >
                <option value="live">Live AIS — Open Waters (real vessels)</option>
                <option value="demo">Demo — synthetic fixtures</option>
                {backendUrl && <option value="backend">Backend API (configured)</option>}
              </select>
            </label>
            {feedChoice === 'live' && (
              <label className="field">Live coverage area (anonymous tier, ≤100 sq° per box)
                <select value={areaKey} onChange={(e) => setAreaKey(e.target.value)} aria-label="Live coverage area">
                  <option value="world">Worldwide — major shipping areas (polled)</option>
                  {LIVE_AREAS.map((a) => (
                    <option key={a.key} value={a.key}>{a.label}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="field">Graphics quality
              <select value={quality} onChange={(e) => setQuality(e.target.value as Quality)}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </label>
            <label className="check"><input type="checkbox" checked={reducedMotion} onChange={(e) => setReducedMotion(e.target.checked)} /> Reduced motion (calm water, no intro flight)</label>
            <label className="field">Renderer
              <select value={coastal?'satellite':use2D ? '2d' : '3d'} onChange={(e) => {setPhoto(false);setCoastal(e.target.value==='satellite');setUse2D(e.target.value === '2d');}}>
                <option value="satellite">Satellite terrain (MapLibre)</option>
                <option value="3d">3D globe (WebGL)</option>
                <option value="2d">2D fallback map</option>
              </select>
            </label>
            <label className="field">Benchmark markers (synthetic, instanced)
              <select value={stressCount} onChange={(e) => setStressCount(Number(e.target.value))} aria-label="Benchmark marker count">
                <option value={0}>Off (fleet only)</option>
                <option value={100}>100</option>
                <option value={1000}>1,000</option>
                <option value={5000}>5,000</option>
              </select>
            </label>
            <label className="check"><input type="checkbox" checked={offlineSim} onChange={(e) => setOfflineSim(e.target.checked)} /> Simulate API outage (test offline state)</label>
            {offlineSim && <button type="button" onClick={() => setOfflineSim(false)}>Retry feed connection</button>}
            <button type="button" onClick={() => setViewRequest({ view: 'indian', nonce: Date.now() })}>Reset camera</button>
            <p className="hint">FPS is measured live in the status strip on this machine. Sea conditions in the vessel panel are a real Open-Meteo marine forecast (model data, labeled); the 3D wave rendering itself remains illustrative.</p>
          </div>
        )}
      </header>

      {offlineSim && (
        <div className="banner banner-offline" role="alert">
          <span><strong>OFFLINE (simulated):</strong> showing last available data. No new positions are being invented.</span>
          <button type="button" onClick={() => setOfflineSim(false)}>Retry</button>
        </div>
      )}
      {webglNote && !use2D && (
        <div className="banner" role="alert">
          <span>WebGL unavailable or context lost — open the 2D fallback.</span>
          <button type="button" onClick={() => {setCoastal(false);setPhoto(false);setUse2D(true);}}>Open 2D map</button>
          <button type="button" onClick={() => setWebglNote(false)}>Dismiss</button>
        </div>
      )}
      {replay && (
        <div className="banner banner-replay" role="status">
          <span><strong>REPLAY</strong> — historical observations at {fmtUtc(new Date(replayMs).toISOString())}. This is not live movement.{baseMode === 'demo' ? ' DEMO data.' : ''}</span>
        </div>
      )}

      <main className="layout">
        {leftOpen && (
          <aside className="side left" aria-label="Fleet explorer">
            <FleetPanel
              vessels={filtered}
              stats={stats}
              selectedId={selectedId}
              onSelect={selectFromList}
              typeFilter={typeFilter}
              setTypeFilter={setTypeFilter}
              freshFilter={freshFilter}
              setFreshFilter={setFreshFilter}
              watchOnly={watchOnly}
              setWatchOnly={setWatchOnly}
              watchlist={watchlist}
              layers={layers}
              setLayers={setLayers}
              refMs={refMs}
              replay={replay}
            />
          </aside>
        )}

        <section className="stage" aria-label="Ocean view">
          {photo ? <Suspense fallback={<p>Loading photogrammetry…</p>}><PhotorealisticMap vessels={filtered} selectedId={selectedId} onSelect={id=>selectVessel(id,false)} mode={mode} modeLabel={modeLabel} nowMs={nowMs} attribution={snapshot?.attribution} showLabels={layers.labels} onClose={()=>{setPhoto(false);setCoastal(true);setUse2D(false);}}/></Suspense> : coastal ? <Suspense fallback={<p>Loading 3D map…</p>}><CoastalMap demo={baseMode === 'demo'} onClose={()=>{setCoastal(false);setUse2D(false);}} onFail={()=>{setCoastal(false);setUse2D(true);}} onSelect={id=>selectVessel(id,false)} reducedMotion={reducedMotion} vessels={filtered} selectedId={selectedId} viewRequest={viewRequest} marine={marine?.status==='ok'?marine.data:undefined}/></Suspense> : use2D ? (
            <Map2D vessels={displayVessels} selectedId={selectedId} onSelect={(id) => selectVessel(id, false)} />
          ) : (
            <>
              <GlobeScene
                vessels={displayVessels}
                tracks={snapshot?.tracks ?? {}}
                selectedId={selectedId}
                layers={layers}
                quality={quality}
                reducedMotion={reducedMotion}
                follow={follow}
                viewRequest={viewRequest}
                stressCount={stressCount}
                onSelect={(id) => selectVessel(id, false)}
                onHover={(h) => {
                  window.clearTimeout(hoverTimeout.current);
                  if (!h) {
                    hoverTimeout.current = window.setTimeout(() => setHover(null), 120);
                  } else setHover(h);
                }}
                onFps={setFps}
                onModelStatus={setModelStatus}
                onFail={() => {setWebglNote(true);setUse2D(true);}}
              />
              <p className="stage-hint">Drag to orbit · Scroll/pinch to zoom · Click a ship to select · Intro flight cancels on first drag</p>
            </>
          )}
          {hover && !use2D && !coastal && !photo && (
            <div className="hover-tip" style={{ left: hover.x + 14, top: hover.y + 14 }} role="tooltip">
              {hover.name}
            </div>
          )}
          {(loading||loadError||mode==='offline')&&<div className="atlas-feed-banner" role="status"><span>{loading?"Connecting to feed. Map is available while data loads.":`Feed unavailable: ${loadError ?? status?.message ?? "Offline"}. Automatic retries enabled.`}</span>{loadError&&<button onClick={()=>setLoadNonce(n=>n+1)}>Retry</button>}<button onClick={()=>setFeedChoice('demo')}>Explicit demo feed</button></div>}
          <div className="stage-badges">{!photo&&mapOnly&&<><button className="atlas-view-btn" onClick={()=>setViewRequest({view:'indian',nonce:Date.now()})}>Indian Ocean</button><button className="atlas-view-btn" onClick={()=>setViewRequest({view:'global',nonce:Date.now()})}>Global</button>{selectedId&&<button className="atlas-view-btn" onClick={()=>flyTo(selectedId)}>Focus vessel</button>}</>}
            {baseMode === 'live' && !photo && <span className={`badge ${mode==='offline'?'badge-offline':freshnessOf(latestObs,nowMs)==='fresh'&&!loading?'badge-live':''}`}>{modeLabel} · {areaLabel}</span>}
            {baseMode === 'demo' && !photo && <span className="badge badge-demo">DEMO — synthetic data</span>}
            {replay && <span className="badge badge-replay">REPLAY</span>}
            {offlineSim && <span className="badge badge-offline">OFFLINE</span>}
            {stressCount > 0 && <span className="badge">+{stressCount.toLocaleString()} benchmark markers</span>}
          </div>
        </section>

        {rightOpen && (
          <aside className="side right" aria-label="Details panel">
            <div className="tabs" role="tablist" aria-label="Detail tabs">
              <button type="button" role="tab" aria-selected={rightTab === 'vessel'} className={rightTab === 'vessel' ? 'on' : ''} onClick={() => setRightTab('vessel')}>Vessel</button>
              <button type="button" role="tab" aria-selected={rightTab === 'alerts'} className={rightTab === 'alerts' ? 'on' : ''} onClick={() => setRightTab('alerts')}>
                Alerts{stats.openReviews ? ` (${stats.openReviews})` : ''}
              </button>
              <button type="button" role="tab" aria-selected={rightTab === 'report'} className={rightTab === 'report' ? 'on' : ''} onClick={() => setRightTab('report')}>Report</button>
            </div>
            {rightTab === 'vessel' && (
              <VesselDetail
                vessel={selectedDisplay}
                track={selectedId ? snapshot?.tracks[selectedId] ?? [] : []}
                refMs={refMs}
                following={follow && !!selectedId}
                onToggleFollow={() => {
                  const next = !follow;
                  setFollow(next);
                  if (next && selectedId) flyTo(selectedId);
                }}
                watched={selectedId ? watchlist.has(selectedId) : false}
                onToggleWatch={() => selectedId && toggleWatch(selectedId)}
                syntheticLabel={baseMode === 'demo'}
                marine={marine}
                modelStatus={use2D||coastal?null:modelStatus}
                onScoreVessel={adapter.scoreVessel ? () => selectedId && void scoreVesselById(selectedId) : undefined}
                scoring={!!selectedId && scoringVesselId === selectedId}
              />
            )}
            {rightTab === 'alerts' && (
              <AlertsPanel
                reviews={snapshot?.reviews ?? []}
                vesselsById={vesselsById}
                onSelectVessel={(id) => { selectVessel(id, true); setRightTab('vessel'); }}
                onUpdateReview={updateReview}
              />
            )}
            {rightTab === 'report' && (
              <div className="panel report-panel">
                <h2>Draft report</h2>
                <p className="muted">Assembles permitted observations for the selected vessel, linked review items, timestamps, limitations and your analyst notes. Preview/export is local only — nothing is sent.</p>
                <pre className="report-preview">{reportText}</pre>
                <div className="detail-actions">
                  <button type="button" onClick={() => setReportOpen(true)}>Preview</button>
                  <button type="button" onClick={copyReport}>Copy</button>
                  <button type="button" onClick={() => download('starforge-draft-report.txt', reportText, 'text/plain')}>Download .txt</button>
                  <button type="button" onClick={() => download('starforge-draft-report.json', reportJson, 'application/json')}>Download .json</button>
                </div>
                {copyMsg && <p className="copy-msg" role="status">{copyMsg}</p>}
              </div>
            )}
          </aside>
        )}
      </main>

      <footer className="bottombar">
        <div className="bottom-row timeline-row">
          <div className="view-btns" role="group" aria-label="Camera views">
            <button type="button" onClick={() => {window.location.href='?view=ships';}}>Vessel studio</button>
            <button type="button" onClick={() => setViewRequest({ view: 'indian', nonce: Date.now() })}>Indian Ocean</button>
            <button type="button" onClick={()=>{setCoastal(c=>!c);setUse2D(false);setPhoto(false);}} aria-pressed={coastal}>3D coast / buildings</button>
            <button type="button" onClick={() => {setCoastal(false);setViewRequest({ view: 'global', nonce: Date.now() });}}>Global</button>
            <button type="button" onClick={() => setViewRequest({ view: 'north', nonce: Date.now() })}>North-up</button>
            <button type="button" onClick={() => setViewRequest({ view: 'angled', nonce: Date.now() })}>Angled 3D</button>
          </div>
          <div className="timeline" aria-label="Timeline and replay controls">
            {!replay ? (
              <button
                type="button"
                disabled={!range || baseMode === 'live'}
                title={baseMode === 'live' ? 'Replay uses historical tracks — available in Demo mode. Live vessels show last-heard positions.' : undefined}
                onClick={() => {
                  if (range) {
                    setReplayMs(range.min);
                    setPlaying(false);
                  }
                }}
              >
                Enter replay
              </button>
            ) : (
              <>
                <span className="badge badge-replay">REPLAY</span>
                <button type="button" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause replay' : 'Play replay'}>{playing ? '❚❚ Pause' : '▶ Play'}</button>
                <label className="sr-only" htmlFor="replay-scrub">Replay time</label>
                <input
                  id="replay-scrub"
                  type="range"
                  min={range?.min ?? 0}
                  max={range?.max ?? 1}
                  value={replayMs}
                  onChange={(e) => {
                    setPlaying(false);
                    setReplayMs(Number(e.target.value));
                  }}
                />
                <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Playback speed">
                  <option value={60}>×60</option>
                  <option value={300}>×300</option>
                  <option value={900}>×900</option>
                  <option value={3600}>×3600</option>
                </select>
                <span className="tls-time">{fmtUtc(new Date(replayMs).toISOString())}</span>
                <button type="button" onClick={() => { setReplayMs(null); setPlaying(false); }}>Return to current</button>
              </>
            )}
            <span className="muted hide-sm">{range ? `Data ${fmtUtc(new Date(range.min).toISOString())} → ${fmtUtc(new Date(range.max).toISOString())}` : ''}</span>
          </div>
        </div>
        <div className="bottom-row status-row">
          <span>Source: <strong>{status?.source ?? '—'}</strong>{baseMode === 'demo' ? ' (synthetic fixtures)' : ''}</span>
          {status?.message && <span className="muted" title={status.message}>{status.message}</span>}
          {snapshot?.attribution && <span className="attr-text muted" title={snapshot.attribution}>{snapshot.attribution}</span>}
          {baseMode === 'live' && (
            <span className="muted">
              {areaKey === 'world'
                ? 'Worldwide major-area polling (terrestrial coverage gaps at sea)'
                : `Live coverage: ${area.label} only (anonymous tier)`}
            </span>
          )}
          <span>{replay ? `Showing ${fmtUtc(new Date(replayMs).toISOString())}` : latestObs ? `Latest obs ${fmtAge(latestObs, nowMs)} · ${fmtUtc(latestObs)}` : 'Latest obs unknown'}</span>
          <span className="legend" aria-label="Legend">
            <i className="lg lg-cargo" />Cargo <i className="lg lg-tanker" />Tanker <i className="lg lg-fishing" />Fishing{' '}
            <i className="lg lg-passenger" />Passenger <i className="lg lg-unknown" />Unknown <i className="lg lg-gap" />Gap/track
          </span>
          <span className="muted">Waves · wakes · ship scale illustrative</span>
          <span className="fps" aria-label="Measured frames per second">{use2D ? '2D map' : `${fps || '—'} FPS`} · {quality}</span>
        </div>
      </footer>

      {reportOpen && (
        <div className="modal-backdrop" onClick={() => setReportOpen(false)}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Report preview" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>Draft report preview</h2>
              <button type="button" onClick={() => setReportOpen(false)} aria-label="Close preview">✕</button>
            </div>
            <pre>{reportText}</pre>
            <p className="muted">Local draft only. Exporting downloads a file to this device; nothing is transmitted.</p>
            <div className="detail-actions">
              <button type="button" onClick={copyReport}>Copy to clipboard</button>
              <button type="button" onClick={() => download('starforge-draft-report.txt', reportText, 'text/plain')}>Download .txt</button>
              <button type="button" onClick={() => download('starforge-draft-report.json', reportJson, 'application/json')}>Download .json</button>
            </div>
            {copyMsg && <p className="copy-msg" role="status">{copyMsg}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
