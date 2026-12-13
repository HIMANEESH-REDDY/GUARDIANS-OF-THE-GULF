import { useEffect, useMemo, useRef, useState } from 'react';
import { Header, type FeedChoice } from './components/layout/Header';
import { Sidebar } from './components/layout/Sidebar';
import type { MapRendererMode } from './components/map/MapPanel';
import { ApiMaritimeAdapter, DemoMaritimeAdapter, mergeObservations } from './data/adapter';
import { retryDelay } from './data/feedHealth';
import { LIVE_AREAS, OpenWatersAdapter } from './data/live';
import { fetchMarineConditions, type MarineConditions } from './data/marine';
import { freshnessOf } from './format';
import { lerpLatLon } from './geo';
import { AisMonitoringPage } from './pages/AisMonitoringPage';
import { AlertsPage } from './pages/AlertsPage';
import { CorrelationPage } from './pages/CorrelationPage';
import { IntelligencePage } from './pages/IntelligencePage';
import { OverviewPage } from './pages/OverviewPage';
import { SarAnalysisPage } from './pages/SarAnalysisPage';
import { SarQualityLabPage } from './pages/SarQualityLabPage';
import {
  checkMpaPointsApi,
  fetchAisDatasetsApi,
  fetchCorrelationRunDetailApi,
  fetchCorrelationRunsApi,
  fetchMpaBoundariesApi,
  type MpaPointCheckResult,
} from './services/fusionApi';
import { fetchSarAnalysesApi, getDefaultSarConfig } from './services/sarApi';
import './styles/sentinel.css';
import type { HoverInfo, ViewRequest } from './three/GlobeScene';
import type { ModelStatus } from './three/vesselModelPlan';
import type {
  AisDatasetSummary,
  BackendCorrelationRun,
  CorrelationRecord,
  DataMode,
  DisplayVessel,
  FeedStatus,
  Layers,
  MapSarDetection,
  MaritimeSnapshot,
  MpaFeatureCollection,
  MpaMetadata,
  NavSectionId,
  Quality,
  ReviewItem,
  SarAnalysisResult,
  VesselObservation,
} from './types';
import { correlateSarDetectionsWithAis } from './utils/correlation';

function displayAt(
  obs: VesselObservation,
  track: MaritimeSnapshot['tracks'][string] | undefined,
  replayMs: number | null,
): DisplayVessel {
  if (replayMs === null || !track || track.length === 0) {
    return { obs, latitude: obs.latitude, longitude: obs.longitude, interpolated: false };
  }
  if (replayMs <= Date.parse(track[0].observedAt)) {
    return {
      obs: { ...obs, observedAt: track[0].observedAt },
      latitude: track[0].latitude,
      longitude: track[0].longitude,
      interpolated: true,
    };
  }
  const last = track[track.length - 1];
  if (replayMs >= Date.parse(last.observedAt)) {
    return {
      obs: { ...obs, observedAt: last.observedAt },
      latitude: last.latitude,
      longitude: last.longitude,
      interpolated: false,
    };
  }
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1];
    const b = track[i];
    const ta = Date.parse(a.observedAt);
    const tb = Date.parse(b.observedAt);
    if (replayMs >= ta && replayMs <= tb) {
      if (b.gapBefore) {
        return {
          obs: { ...obs, observedAt: a.observedAt },
          latitude: a.latitude,
          longitude: a.longitude,
          interpolated: false,
        };
      }
      const t = tb === ta ? 0 : (replayMs - ta) / (tb - ta);
      const [lat, lon] = lerpLatLon(a.latitude, a.longitude, b.latitude, b.longitude, t);
      return {
        obs: { ...obs, observedAt: a.observedAt },
        latitude: lat,
        longitude: lon,
        interpolated: t > 0 && t < 1,
      };
    }
  }
  return { obs, latitude: obs.latitude, longitude: obs.longitude, interpolated: false };
}

function initialSectionFromUrl(): NavSectionId {
  const sec = new URLSearchParams(window.location.search).get('section');
  if (
    sec === 'ais' ||
    sec === 'sar' ||
    sec === 'quality' ||
    sec === 'correlation' ||
    sec === 'intelligence' ||
    sec === 'alerts'
  )
    return sec;
  return 'overview';
}

export default function App() {
  const backendUrl = (import.meta.env.VITE_MARITIME_API_URL as string | undefined)?.trim() || '';
  const [section, setSection] = useState<NavSectionId>(initialSectionFromUrl);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [feedChoice, setFeedChoice] = useState<FeedChoice>(() => {
    const param = new URLSearchParams(window.location.search).get('feed');
    if (param === 'demo') return 'demo';
    if (param === 'live') return 'live';
    if (backendUrl) return 'backend';
    return 'live';
  });
  const [areaKey, setAreaKey] = useState('sri-lanka');
  const sarEnvUrl = (import.meta.env.VITE_SAR_API_URL as string | undefined)?.trim() || '';
  const [sarMode, setSarMode] = useState<'demo' | 'api'>(() => {
    const sarParam = new URLSearchParams(window.location.search).get('sar');
    if (sarParam === 'demo') return 'demo';
    if (sarParam === 'api') return 'api';
    if (sarEnvUrl || backendUrl) return 'api';
    return 'demo';
  });
  const sarModeManualRef = useRef(false);

  // In local dev without env vars, detect whether the deterministic SAR API is ready at 127.0.0.1:8000.
  useEffect(() => {
    if (!import.meta.env.DEV || sarEnvUrl || backendUrl || sarModeManualRef.current) return;
    const sarParam = new URLSearchParams(window.location.search).get('sar');
    if (sarParam === 'demo') return;
    let cancelled = false;
    fetch('http://127.0.0.1:8000/api/health', { signal: AbortSignal.timeout(2500) })
      .then((r) => (r.ok ? r.json() : null))
      .then((h: { sar_detector_ready?: boolean } | null) => {
        if (!cancelled && h?.sar_detector_ready && !sarModeManualRef.current) {
          setSarMode('api');
        }
      })
      .catch(() => {
        /* local backend not running; remain in explicit DEMO fallback */
      });
    return () => {
      cancelled = true;
    };
  }, [sarEnvUrl, backendUrl]);

  const area = LIVE_AREAS.find((a) => a.key === areaKey) ?? LIVE_AREAS[0];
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
  const [selectedAlertId, setSelectedAlertId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [freshFilter, setFreshFilter] = useState('all');
  const [watchOnly, setWatchOnly] = useState(false);
  const [watchlist, setWatchlist] = useState<Set<string>>(new Set());
  const [layers, setLayers] = useState<Layers>({
    labels: true,
    tracks: true,
    wakes: false,
    clusters: true,
  });
  const [quality] = useState<Quality>('high');
  const [reducedMotion] = useState(false);
  const [renderer, setRenderer] = useState<MapRendererMode>('satellite');
  const [follow, setFollow] = useState(false);
  const [viewRequest, setViewRequest] = useState<ViewRequest | null>(null);
  const [, setFps] = useState(0);
  const [, setModelStatus] = useState<ModelStatus | null>(null);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [marine, setMarine] = useState<{
    status: 'loading' | 'ok' | 'error';
    data?: MarineConditions;
  } | null>(null);

  const [replayMs, setReplayMs] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(300);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const hoverTimeout = useRef<number | undefined>(undefined);
  const trackFetchedFor = useRef<Set<string>>(new Set());

  // SAR, AIS Archive, Correlation & MPA state
  const effectiveApiUrl =
    getDefaultSarConfig().baseUrl || (import.meta.env.DEV ? 'http://127.0.0.1:8000' : '');
  const [sarAnalyses, setSarAnalyses] = useState<SarAnalysisResult[]>([]);
  const [selectedSarId, setSelectedSarId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('sarId'),
  );
  const [aisDatasets, setAisDatasets] = useState<AisDatasetSummary[]>([]);
  const [correlationRuns, setCorrelationRuns] = useState<BackendCorrelationRun[]>([]);
  const [activeCorrelationRun, setActiveCorrelationRun] = useState<BackendCorrelationRun | null>(null);
  const [mpaGeojson, setMpaGeojson] = useState<MpaFeatureCollection | null>(null);
  const [mpaMetadata, setMpaMetadata] = useState<MpaMetadata | null>(null);
  const [mpaReloadNonce, setMpaReloadNonce] = useState(0);
  const [vesselMpaMap, setVesselMpaMap] = useState<Record<string, MpaPointCheckResult>>({});
  const [selectedSarMapId, setSelectedSarMapId] = useState<string | null>(null);

  const selectSarAnalysis = (analysis: SarAnalysisResult) => {
    setSelectedSarId(analysis.analysisId);
    const params = new URLSearchParams(window.location.search);
    params.set('sarId', analysis.analysisId);
    window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`);
  };

  // Hydrate persisted SAR scenes, AIS CSV archives, and correlation runs from FastAPI
  useEffect(() => {
    if (sarMode !== 'api' || !effectiveApiUrl) return;
    let cancelled = false;
    Promise.allSettled([
      fetchSarAnalysesApi(effectiveApiUrl, 25),
      fetchAisDatasetsApi(effectiveApiUrl),
      fetchCorrelationRunsApi(effectiveApiUrl, undefined, 25),
    ]).then(([sarRes, aisRes, corrRes]) => {
      if (cancelled) return;
      if (sarRes.status === 'fulfilled' && sarRes.value.length > 0) {
        setSarAnalyses((prev) => {
          const demoOnly = prev.filter((x) => x.isDemo);
          return [...sarRes.value, ...demoOnly];
        });
      }
      if (aisRes.status === 'fulfilled') setAisDatasets(aisRes.value);
      if (corrRes.status === 'fulfilled') {
        setCorrelationRuns(corrRes.value);
        if (corrRes.value[0]) {
          void fetchCorrelationRunDetailApi(effectiveApiUrl, corrRes.value[0].correlation_run_id)
            .then((detail) => {
              if (!cancelled) setActiveCorrelationRun((cur) => cur ?? detail);
            })
            .catch(() => {});
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [sarMode, effectiveApiUrl]);

  // Hydrate MPA boundaries whenever backend URL is configured or custom MPA uploaded
  useEffect(() => {
    if (!effectiveApiUrl) return;
    let cancelled = false;
    fetchMpaBoundariesApi(effectiveApiUrl)
      .then((res) => {
        if (!cancelled) {
          setMpaGeojson(res.geojson);
          setMpaMetadata(res.metadata);
        }
      })
      .catch(() => {
        if (!cancelled) setMpaMetadata({ available: false, feature_count: 0 });
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveApiUrl, mpaReloadNonce]);

  // Check AIS vessel MPA proximity when vessels or MPA boundaries load
  useEffect(() => {
    if (!effectiveApiUrl || !mpaMetadata?.available || !snapshot?.vessels?.length) {
      setVesselMpaMap({});
      return;
    }
    let cancelled = false;
    const pts = snapshot.vessels
      .slice(0, 200)
      .map((v) => ({ id: v.id, latitude: v.latitude, longitude: v.longitude }));
    checkMpaPointsApi(effectiveApiUrl, pts, 25)
      .then((res) => {
        if (cancelled) return;
        const map: Record<string, MpaPointCheckResult> = {};
        res.results.forEach((r) => {
          map[r.id] = r;
        });
        setVesselMpaMap(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [effectiveApiUrl, mpaMetadata?.available, mpaMetadata?.feature_count, snapshot?.vessels]);

  const navigateSection = (next: NavSectionId) => {
    setSection(next);
    const params = new URLSearchParams(window.location.search);
    if (next === 'overview') params.delete('section');
    else params.set('section', next);
    const query = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  };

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
      cancelled = true;
      abort.abort();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [adapter, loadNonce, feedChoice]);

  useEffect(() => {
    if (!adapter.subscribe || loading || loadError) return;
    const unsub = adapter.subscribe((v) => {
      setSnapshot((s) =>
        s
          ? {
              ...s,
              vessels: mergeObservations(s.vessels, [v]),
              latestObservedAt:
                !s.latestObservedAt || Date.parse(v.observedAt) > Date.parse(s.latestObservedAt)
                  ? v.observedAt
                  : s.latestObservedAt,
            }
          : s,
      );
    });
    return unsub;
  }, [adapter, loading, loadError]);

  useEffect(() => {
    if (loading || loadError || feedChoice === 'demo') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const st = await adapter.getStatus();
        if (!cancelled) setStatus(st);
      } catch {
        if (!cancelled)
          setStatus({ mode: 'offline', source: 'AIS feed', message: 'Status request failed' });
      }
      if (!cancelled) timer = setTimeout(check, 5000);
    };
    void check();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [adapter, loading, loadError, feedChoice]);

  const baseMode: 'demo' | 'live' =
    feedChoice === 'demo' || status?.mode === 'demo' ? 'demo' : 'live';
  const latestObs = snapshot?.latestObservedAt ?? status?.latestObservedAt;
  const replay = replayMs !== null;
  const mode: DataMode =
    loading || !!loadError || status?.mode === 'offline' ? 'offline' : replay ? 'replay' : baseMode;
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
    return snapshot.vessels.map((v) =>
      displayAt(v, snapshot.tracks[v.id], replay ? replayMs : null),
    );
  }, [snapshot, replayMs, replay]);

  const filteredVessels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return displayVessels.filter((v) => {
      const o = v.obs;
      if (
        q &&
        !`${o.name ?? ''} ${o.id} ${o.mmsi ?? ''} ${o.imo ?? ''}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (typeFilter !== 'all' && o.category !== typeFilter) return false;
      if (freshFilter !== 'all' && freshnessOf(o.observedAt, refMs) !== freshFilter) return false;
      if (watchOnly && !watchlist.has(o.id)) return false;
      return true;
    });
  }, [displayVessels, search, typeFilter, freshFilter, watchOnly, watchlist, refMs]);

  const selectedDisplay = displayVessels.find((v) => v.obs.id === selectedId) ?? null;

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
        /* ignore track unavailability */
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, adapter, feedChoice, areaKey]);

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

  const vesselsById = useMemo(
    () => new Map((snapshot?.vessels ?? []).map((v) => [v.id, v])),
    [snapshot],
  );

  const modeLabel = replay
    ? `REPLAY${baseMode === 'demo' ? ' · DEMO' : ''}`
    : baseMode === 'demo'
      ? 'DEMO'
      : loading
        ? 'CONNECTING'
        : loadError
          ? 'UNAVAILABLE'
          : status?.mode === 'offline'
            ? 'OFFLINE'
            : !latestObs
              ? 'AIS · NO OBS'
              : freshnessOf(latestObs, nowMs) === 'fresh'
                ? 'AIS · LIVE'
                : 'AIS · DELAYED';

  const updateReview = (id: string, patch: Partial<ReviewItem>) => {
    setSnapshot((s) =>
      s
        ? { ...s, reviews: s.reviews.map((r) => (r.id === id ? { ...r, ...patch } : r)) }
        : s,
    );
    if (adapter.updateReview) {
      void adapter
        .updateReview(id, { status: patch.status, notes: patch.notes })
        .then((saved) => {
          setSnapshot((s) =>
            s ? { ...s, reviews: s.reviews.map((r) => (r.id === id ? saved : r)) } : s,
          );
        })
        .catch(() => {
          /* preserve local optimistic update if backend request fails */
        });
    }
  };

  const toggleWatch = (id: string) =>
    setWatchlist((w) => {
      const n = new Set(w);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const openAlertsCount = (snapshot?.reviews ?? []).filter(
    (r) => r.status === 'new' || r.status === 'reviewing',
  ).length;
  const latestSar =
    (selectedSarId ? sarAnalyses.find((s) => s.analysisId === selectedSarId) : undefined) ??
    sarAnalyses[0] ??
    null;

  const refreshBackendReviews = () => {
    if (!effectiveApiUrl) return;
    fetch(`${effectiveApiUrl.replace(/\/$/, '')}/api/reviews`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((revs: ReviewItem[] | null) => {
        if (Array.isArray(revs)) {
          setSnapshot((s) => (s ? { ...s, reviews: revs } : s));
        }
      })
      .catch(() => {});
  };

  // Unified map georeferenced SAR detections (never invent coordinates for un-georeferenced chips)
  const mapSarDetections = useMemo<MapSarDetection[]>(() => {
    const corrByKey = new Map<string, string>();
    const corrMpaByKey = new Map<string, { mpaName?: string; insideMpa?: boolean; reason?: string; matched?: string }>();
    for (const run of correlationRuns) {
      if (run.correlation_run_id === activeCorrelationRun?.correlation_run_id && activeCorrelationRun.items) {
        for (const item of activeCorrelationRun.items) {
          const statusKey =
            item.classification === 'Matched (Consistent)'
              ? 'matched'
              : item.classification === 'Unmatched SAR (Potential AIS-Dark)'
                ? 'unmatched'
                : 'insufficient';
          const k = `${item.sar_analysis_id}:${item.detection_id}`;
          corrByKey.set(k, statusKey);
          corrMpaByKey.set(k, {
            mpaName: item.mpa_name ?? undefined,
            insideMpa: item.inside_mpa,
            reason: item.reason,
            matched: item.matched_vessel_name ?? undefined,
          });
        }
      }
    }
    const pts: MapSarDetection[] = [];
    for (const sar of sarAnalyses) {
      for (const d of sar.detections) {
        if (typeof d.latitude !== 'number' || typeof d.longitude !== 'number') continue;
        const k = `${sar.analysisId}:${d.id}`;
        const cStatus = (corrByKey.get(k) as MapSarDetection['correlationStatus']) ?? 'uncorrelated';
        const extra = corrMpaByKey.get(k);
        pts.push({
          id: d.id,
          sarAnalysisId: sar.analysisId,
          sarFilename: sar.metadata.fileName,
          acquisitionTimestamp: sar.metadata.acquisitionTimestamp,
          latitude: d.latitude,
          longitude: d.longitude,
          confidence: d.confidence,
          correlationStatus: cStatus,
          matchedVesselName: extra?.matched,
          mpaName: extra?.mpaName ?? d.mpaName,
          insideMpa: extra?.insideMpa ?? d.insideMpa,
          reason: extra?.reason,
        });
      }
    }
    return pts;
  }, [sarAnalyses, correlationRuns, activeCorrelationRun]);

  const activeCorrelationRecords = useMemo<CorrelationRecord[]>(() => {
    if (activeCorrelationRun?.items) {
      return activeCorrelationRun.items.map((item) => ({
        id: item.id,
        sarDetectionId: item.detection_id,
        sarAcquisitionTime: activeCorrelationRun.acquisition_timestamp ?? undefined,
        latitude: typeof item.latitude === 'number' ? item.latitude : undefined,
        longitude: typeof item.longitude === 'number' ? item.longitude : undefined,
        detectionConfidence: item.detection_confidence,
        matchedVesselId: item.matched_vessel_id ?? undefined,
        matchedVesselName: item.matched_vessel_name ?? undefined,
        matchedMmsi: item.matched_mmsi ?? undefined,
        timeDifferenceMinutes:
          typeof item.time_delta_minutes === 'number' ? item.time_delta_minutes : undefined,
        distanceDifferenceKm: typeof item.distance_km === 'number' ? item.distance_km : undefined,
        matchStatus: item.classification,
        reason: item.reason,
        isDemo: false,
        insideMpa: item.inside_mpa,
        nearMpa: item.near_mpa,
        mpaName: item.mpa_name ?? undefined,
        nearestMpaName: item.nearest_mpa_name ?? undefined,
        mpaDistanceKm: typeof item.mpa_distance_km === 'number' ? item.mpa_distance_km : undefined,
        linkedBehavioralFlag: item.linked_behavioral_flag,
      }));
    }
    return correlateSarDetectionsWithAis(latestSar, snapshot?.vessels ?? [], {
      distanceToleranceKm: 15,
      timeToleranceMinutes: 120,
    });
  }, [activeCorrelationRun, latestSar, snapshot?.vessels]);

  return (
    <div className="os-shell">
      <a className="os-skip-link" href="#os-main-content">
        Skip to main content
      </a>
      <Sidebar
        active={section}
        onSelect={navigateSection}
        openMobile={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        openAlertsCount={openAlertsCount}
        sarDetectionsCount={latestSar?.numberOfDetections ?? 0}
        feedModeLabel={
          feedChoice === 'backend'
            ? 'FastAPI Backend (AIS Rules + Model 3 QA)'
            : feedChoice === 'live'
              ? 'Open Waters Live AIS'
              : 'Demo Fixtures (Synthetic)'
        }
        sarMode={sarMode}
      />

      <div className="os-main-col">
        <Header
          section={section}
          search={search}
          onSearchChange={setSearch}
          feedChoice={feedChoice}
          onFeedChoiceChange={(next) => {
            setFeedChoice(next);
            setReplayMs(null);
            setPlaying(false);
          }}
          backendConfigured={Boolean(backendUrl)}
          areaKey={areaKey}
          onAreaKeyChange={setAreaKey}
          mode={mode}
          modeLabel={modeLabel}
          latestObs={latestObs}
          nowMs={nowMs}
          sarMode={sarMode}
          onSarModeChange={(next) => {
            sarModeManualRef.current = true;
            setSarMode(next);
          }}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main id="os-main-content" tabIndex={-1} className="os-content-scroll">
          {section === 'overview' && (
            <OverviewPage
              vessels={displayVessels}
              reviews={snapshot?.reviews ?? []}
              tracks={snapshot?.tracks ?? {}}
              sarAnalyses={sarAnalyses}
              aisDatasets={aisDatasets}
              latestCorrelationRun={activeCorrelationRun ?? correlationRuns[0] ?? null}
              sarDetectionsOnMap={mapSarDetections}
              selectedSarMapId={selectedSarMapId}
              onSelectSarMapDetection={(det) => {
                setSelectedSarMapId(`${det.sarAnalysisId}:${det.id}`);
                const match = sarAnalyses.find((s) => s.analysisId === det.sarAnalysisId);
                if (match) selectSarAnalysis(match);
              }}
              mpaGeojson={mpaGeojson}
              mpaMetadata={mpaMetadata}
              apiBaseUrl={effectiveApiUrl}
              onMpaReloadNeeded={() => setMpaReloadNonce((n) => n + 1)}
              refMs={refMs}
              nowMs={nowMs}
              mode={mode}
              modeLabel={modeLabel}
              demoMode={baseMode === 'demo'}
              attribution={snapshot?.attribution}
              layers={layers}
              quality={quality}
              reducedMotion={reducedMotion}
              renderer={renderer}
              onRendererChange={setRenderer}
              selectedVesselId={selectedId}
              onSelectVessel={(id) => {
                setSelectedId(id);
                if (id) setViewRequest({ view: 'vessel', vesselId: id, nonce: Date.now() });
              }}
              viewRequest={viewRequest}
              onViewRequest={setViewRequest}
              hover={hover}
              onHover={(h) => {
                window.clearTimeout(hoverTimeout.current);
                if (!h) hoverTimeout.current = window.setTimeout(() => setHover(null), 120);
                else setHover(h);
              }}
              onFps={setFps}
              onModelStatus={setModelStatus}
              marine={marine?.status === 'ok' ? marine.data : undefined}
              onNavigate={navigateSection}
              onSelectAlert={(revId) => setSelectedAlertId(revId)}
            />
          )}

          {section === 'ais' && (
            <AisMonitoringPage
              vessels={displayVessels}
              filteredVessels={filteredVessels}
              tracks={snapshot?.tracks ?? {}}
              selectedId={selectedId}
              onSelectVessel={(id) => {
                setSelectedId(id);
                if (id) setViewRequest({ view: 'vessel', vesselId: id, nonce: Date.now() });
              }}
              typeFilter={typeFilter}
              onTypeFilterChange={setTypeFilter}
              freshFilter={freshFilter}
              onFreshFilterChange={setFreshFilter}
              watchOnly={watchOnly}
              onWatchOnlyChange={setWatchOnly}
              watchlist={watchlist}
              onToggleWatch={toggleWatch}
              follow={follow}
              onToggleFollow={() => setFollow((f) => !f)}
              search={search}
              onSearchChange={setSearch}
              layers={layers}
              onLayersChange={setLayers}
              quality={quality}
              reducedMotion={reducedMotion}
              renderer={renderer}
              onRendererChange={setRenderer}
              viewRequest={viewRequest}
              onViewRequest={setViewRequest}
              hover={hover}
              onHover={(h) => {
                window.clearTimeout(hoverTimeout.current);
                if (!h) hoverTimeout.current = window.setTimeout(() => setHover(null), 120);
                else setHover(h);
              }}
              onFps={setFps}
              onModelStatus={setModelStatus}
              demoMode={baseMode === 'demo'}
              mode={mode}
              modeLabel={modeLabel}
              nowMs={nowMs}
              refMs={refMs}
              attribution={snapshot?.attribution}
              loading={loading}
              loadError={loadError}
              onRetryLoad={() => setLoadNonce((n) => n + 1)}
              marine={marine}
              backendUrl={effectiveApiUrl}
              onOpenIntelligence={() => navigateSection('intelligence')}
              onOpenReport={() => navigateSection('alerts')}
              replay={replay}
              replayMs={replayMs}
              range={range}
              playing={playing}
              speed={speed}
              onEnterReplay={() => {
                if (range) {
                  setReplayMs(range.min);
                  setPlaying(false);
                }
              }}
              onExitReplay={() => {
                setReplayMs(null);
                setPlaying(false);
              }}
              onTogglePlay={() => setPlaying((p) => !p)}
              onScrubReplay={(ms) => {
                setPlaying(false);
                setReplayMs(ms);
              }}
              onSpeedChange={setSpeed}
              aisDatasets={aisDatasets}
              onAisDatasetsChange={(nextDatasets) => setAisDatasets(nextDatasets)}
              sarDetections={mapSarDetections}
              mpaGeojson={mpaGeojson}
              mpaMetadata={mpaMetadata}
              vesselMpaMap={vesselMpaMap}
            />
          )}

          {section === 'sar' && (
            <SarAnalysisPage
              sarMode={sarMode}
              onSarModeChange={(next) => {
                sarModeManualRef.current = true;
                setSarMode(next);
              }}
              sarAnalyses={sarAnalyses}
              latestAnalysis={latestSar}
              onSelectAnalysis={selectSarAnalysis}
              onAnalysisComplete={(res) => {
                setSarAnalyses((prev) => [res, ...prev.filter((x) => x.analysisId !== res.analysisId).slice(0, 24)]);
                selectSarAnalysis(res);
              }}
              onGoToCorrelation={() => navigateSection('correlation')}
            />
          )}

          {section === 'quality' && (
            <SarQualityLabPage apiBaseUrl={effectiveApiUrl} />
          )}

          {section === 'correlation' && (
            <CorrelationPage
              sarMode={sarMode}
              apiBaseUrl={effectiveApiUrl}
              sarAnalyses={sarAnalyses}
              selectedSarAnalysis={latestSar}
              onSelectSarAnalysis={selectSarAnalysis}
              aisDatasets={aisDatasets}
              vessels={snapshot?.vessels ?? []}
              tracks={snapshot?.tracks ?? {}}
              correlationRuns={correlationRuns}
              activeCorrelationRun={activeCorrelationRun}
              onSelectCorrelationRun={(run) => setActiveCorrelationRun(run)}
              onCorrelationCompleted={(run) => {
                setActiveCorrelationRun(run);
                setCorrelationRuns((prev) => [
                  run,
                  ...prev.filter((r) => r.correlation_run_id !== run.correlation_run_id),
                ]);
                refreshBackendReviews();
              }}
              onLoadDemoSar={(res) => {
                setSarAnalyses((prev) => [res, ...prev.slice(0, 24)]);
                selectSarAnalysis(res);
              }}
              onGoToSar={() => navigateSection('sar')}
              onGoToAisImport={() => navigateSection('ais')}
              onSelectVesselAndViewAis={(vesselId) => {
                setSelectedId(vesselId);
                navigateSection('ais');
              }}
              onOpenSarAlerts={(sarId) => {
                const matchAlert = (snapshot?.reviews ?? []).find((r) => r.sarAnalysisId === sarId);
                if (matchAlert) setSelectedAlertId(matchAlert.id);
                navigateSection('alerts');
              }}
            />
          )}

          {section === 'intelligence' && (
            <IntelligencePage
              apiBaseUrl={effectiveApiUrl}
              selectedVesselId={selectedId}
              selectedVesselName={selectedDisplay?.obs.name ?? selectedId ?? undefined}
            />
          )}

          {section === 'alerts' && (
            <AlertsPage
              reviews={snapshot?.reviews ?? []}
              vesselsById={vesselsById}
              selectedDisplay={selectedDisplay}
              selectedAlertId={selectedAlertId}
              onSelectAlert={setSelectedAlertId}
              onUpdateReview={updateReview}
              onInspectVessel={(vid) => {
                setSelectedId(vid);
                navigateSection('ais');
              }}
              onInspectSarScene={(sarId) => {
                const match = sarAnalyses.find((s) => s.analysisId === sarId);
                if (match) selectSarAnalysis(match);
                navigateSection('sar');
              }}
              apiBaseUrl={effectiveApiUrl}
              sarAnalyses={sarAnalyses}
              correlationRecords={activeCorrelationRecords}
              mpaMetadata={mpaMetadata}
              refMs={refMs}
              modeLabel={modeLabel}
              replayTime={replay && replayMs ? new Date(replayMs).toISOString() : null}
            />
          )}
        </main>
      </div>
    </div>
  );
}
