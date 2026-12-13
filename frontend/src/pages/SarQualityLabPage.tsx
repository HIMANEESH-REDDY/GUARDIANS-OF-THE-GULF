import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  approveSarQualityAnnotation,
  createSarQualityAnnotation,
  downloadSarQualityDataset,
  exportSarQualityDataset,
  fetchSarQualityModelStatus,
  fetchSarQualityScene,
  fetchSarQualityScenes,
  fetchSarQualityVersions,
  trainSarQualityModel,
  uploadSarQualityScene,
  type SarQualityAnnotation,
  type SarQualityDatasetVersion,
  type SarQualityDecision,
  type SarQualityModelStatus,
  type SarQualityScene,
} from '../services/sarQualityApi';
import './sarQualityLab.css';

interface SarQualityLabPageProps {
  apiBaseUrl: string;
}

const CRITERIA: Array<{ key: string; label: string; help: string }> = [
  { key: 'radiometric_calibration_verified', label: 'Radiometric calibration', help: 'Verified against product processing metadata or source evidence.' },
  { key: 'thermal_noise_status_verified', label: 'Thermal-noise processing', help: 'Processing status is explicitly supported by source evidence.' },
  { key: 'terrain_correction_verified', label: 'Terrain correction', help: 'Geometric terrain correction is confirmed, not assumed.' },
  { key: 'geolocation_quality_verified', label: 'Geolocation quality', help: 'Geolocation quality is supported by documented evidence.' },
  { key: 'coverage_acceptable', label: 'Scene coverage', help: 'Coverage is sufficient for the intended scene-level analysis.' },
  { key: 'saturation_acceptable', label: 'Saturation / clipping', help: 'Saturation and clipping have been assessed.' },
  { key: 'metadata_consistent', label: 'Metadata consistency', help: 'Manifest, annotation and measurement metadata agree.' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value?: string | null): string {
  if (!value) return 'Not supplied';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function featureValue(value: number | boolean | null, unit = ''): string {
  if (value === null || value === undefined) return 'Not measured';
  if (typeof value === 'boolean') return value ? 'Confirmed' : 'Not confirmed';
  return `${Number(value.toFixed(3))}${unit}`;
}

function decisionLabel(decision?: SarQualityDecision | null): string {
  if (decision === 'usable') return 'Usable';
  if (decision === 'unusable') return 'Unusable';
  if (decision === 'needs_more_data') return 'Needs more data';
  return 'Awaiting review';
}

function annotationState(annotation: SarQualityAnnotation | null): string {
  if (!annotation) return 'Awaiting review';
  if (annotation.approved) return 'Approved label';
  return 'Awaiting independent approval';
}

export function SarQualityLabPage({ apiBaseUrl }: SarQualityLabPageProps) {
  const [scenes, setScenes] = useState<SarQualityScene[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const [selectedScene, setSelectedScene] = useState<SarQualityScene | null>(null);
  const [versions, setVersions] = useState<SarQualityDatasetVersion[]>([]);
  const [modelStatus, setModelStatus] = useState<SarQualityModelStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reviewerTag, setReviewerTag] = useState('');
  const [reviewerToken, setReviewerToken] = useState('');
  const [approverTag, setApproverTag] = useState('');
  const [approverToken, setApproverToken] = useState('');
  const [decision, setDecision] = useState<SarQualityDecision>('usable');
  const [notes, setNotes] = useState('');
  const [criteria, setCriteria] = useState<Record<string, string>>({});
  const [evidenceRefs, setEvidenceRefs] = useState<string[]>([]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  const refresh = useCallback(async (preferredId?: string | null) => {
    setLoading(true);
    setError('');
    try {
      const [nextScenes, nextVersions, nextStatus] = await Promise.all([
        fetchSarQualityScenes(apiBaseUrl),
        fetchSarQualityVersions(apiBaseUrl),
        fetchSarQualityModelStatus(apiBaseUrl),
      ]);
      const safeNextScenes = Array.isArray(nextScenes) ? nextScenes : [];
      const safeNextVersions = Array.isArray(nextVersions) ? nextVersions : [];
      setScenes(safeNextScenes);
      setVersions(safeNextVersions);
      setModelStatus(nextStatus);
      const nextId = preferredId ?? selectedIdRef.current ?? safeNextScenes[0]?.scene_id ?? null;
      setSelectedId(nextId);
      if (nextId) {
        const detail = await fetchSarQualityScene(apiBaseUrl, nextId);
        setSelectedScene(detail);
      } else {
        setSelectedScene(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the SAR annotation workspace.');
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl]);

  useEffect(() => {
    void refresh(null);
  }, [refresh]);

  useEffect(() => {
    if (!selectedId) {
      setSelectedScene(null);
      return;
    }
    let cancelled = false;
    fetchSarQualityScene(apiBaseUrl, selectedId)
      .then((scene) => {
        if (!cancelled) setSelectedScene(scene);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load scene details.');
      });
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, selectedId]);

  useEffect(() => {
    const evidence = selectedScene?.metadata.evidence_files ?? [];
    if (evidence.length) setEvidenceRefs(evidence.slice(0, 2));
    else setEvidenceRefs([]);
    setCriteria({});
    setNotes('');
    setDecision('usable');
    setApproverTag('');
    setReviewerToken('');
    setApproverToken('');
  }, [selectedScene?.scene_id, selectedScene?.latest_annotation?.annotation_id]);

  const safeScenes = Array.isArray(scenes) ? scenes : [];
  const approvedLabels = useMemo(
    () => safeScenes.filter((scene) => scene.latest_annotation?.approved).length,
    [safeScenes],
  );
  const pendingReviews = useMemo(
    () => safeScenes.filter((scene) => scene.latest_annotation && !scene.latest_annotation.approved).length
      + safeScenes.filter((scene) => !scene.latest_annotation).length,
    [safeScenes],
  );

  const handleUpload = async (file?: File) => {
    if (!file) return;
    setBusy('upload');
    setError('');
    setNotice('');
    try {
      const scene = await uploadSarQualityScene(apiBaseUrl, file);
      setNotice(`Validated Sentinel-1 product ${scene.metadata.product_id} and added it to the review queue.`);
      await refresh(scene.scene_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scene ingestion failed.');
    } finally {
      setBusy('');
    }
  };

  const saveAnnotation = async () => {
    if (!selectedScene) return;
    if (reviewerTag.trim().length < 2) {
      setError('Enter a non-identifying analyst handle before saving a review.');
      return;
    }
    if (modelStatus?.reviewer_auth_enabled && reviewerToken.length < 32) {
      setError('Enter the configured analyst bearer token (at least 32 characters).');
      return;
    }
    if (!evidenceRefs.length) {
      setError('Select at least one evidence item from the SAFE product.');
      return;
    }
    setBusy('annotation');
    setError('');
    setNotice('');
    try {
      const criteriaPayload = Object.fromEntries(
        CRITERIA.map(({ key }) => [key, criteria[key] === '' || criteria[key] === undefined ? null : criteria[key] === 'true']),
      );
      await createSarQualityAnnotation(apiBaseUrl, selectedScene.scene_id, {
        reviewer_tag: reviewerTag.trim(),
        decision,
        criteria: criteriaPayload,
        evidence_refs: evidenceRefs,
        notes,
        reviewerToken: modelStatus?.reviewer_auth_enabled ? reviewerToken : undefined,
      });
      setNotice('Review saved as a new immutable annotation revision. A different analyst must approve it before dataset export.');
      await refresh(selectedScene.scene_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the annotation.');
    } finally {
      setBusy('');
    }
  };

  const approveLatest = async (annotation: SarQualityAnnotation) => {
    if (approverTag.trim().length < 2) {
      setError('Enter a separate approver handle.');
      return;
    }
    if (modelStatus?.reviewer_auth_enabled && approverToken.length < 32) {
      setError('Enter the independent approver bearer token (at least 32 characters).');
      return;
    }
    setBusy('approve');
    setError('');
    setNotice('');
    try {
      await approveSarQualityAnnotation(
        apiBaseUrl,
        annotation.annotation_id,
        approverTag.trim(),
        modelStatus?.reviewer_auth_enabled ? approverToken : undefined,
      );
      setNotice('Independent approval recorded. This label is now eligible for a future dataset snapshot.');
      await refresh(selectedScene?.scene_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not approve this annotation.');
    } finally {
      setBusy('');
    }
  };

  const createExport = async () => {
    setBusy('export');
    setError('');
    setNotice('');
    try {
      const version = await exportSarQualityDataset(apiBaseUrl);
      setNotice(`Created dataset snapshot v${version.version}. ${version.readiness_note}`);
      await refresh(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dataset export failed.');
    } finally {
      setBusy('');
    }
  };

  const downloadVersion = async (version: number) => {
    setBusy(`download-${version}`);
    setError('');
    try {
      const blob = await downloadSarQualityDataset(apiBaseUrl, version);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `sar-scene-quality-v${String(version).padStart(4, '0')}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dataset download failed.');
    } finally {
      setBusy('');
    }
  };

  const trainVersion = async (version: number) => {
    setBusy(`train-${version}`);
    setError('');
    setNotice('');
    try {
      const result = await trainSarQualityModel(apiBaseUrl, version);
      setNotice(`Model 3 training result: ${result.training_status}.`);
      await refresh(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Model 3 training failed.');
    } finally {
      setBusy('');
    }
  };

  const currentAnnotation = selectedScene?.latest_annotation ?? null;
  const previewUrl = selectedScene
    ? `${apiBaseUrl.replace(/\/+$/, '')}/api/model3/sar-quality/scenes/${encodeURIComponent(selectedScene.scene_id)}/preview`
    : '';

  return (
    <section className="sq-page">
      <div className="sq-hero">
        <div>
          <div className="sq-eyebrow">MODEL 3 · DATA GOVERNANCE</div>
          <h2>SAR Scene Annotation Lab</h2>
          <p>Review genuine Sentinel-1 SAFE products, preserve source evidence, and approve scene-quality labels before they enter Model 3 training.</p>
        </div>
        <div className="sq-model-status">
          <span className={modelStatus?.model_loaded ? 'is-ready' : 'is-fallback'} />
          <div>
            <strong>{modelStatus?.model_loaded ? 'XGBoost model loaded' : 'Rules fallback active'}</strong>
            <small>{modelStatus?.training_status ?? 'Checking model status'}</small>
          </div>
        </div>
      </div>

      {error ? <div className="sq-banner is-error" role="alert">{error}</div> : null}
      {notice ? <div className="sq-banner is-notice" role="status">{notice}</div> : null}

      <div className="sq-stats">
        <div className="sq-stat"><span>SAFE scenes</span><strong>{scenes.length}</strong><small>Validated products</small></div>
        <div className="sq-stat"><span>Pending review</span><strong>{pendingReviews}</strong><small>Awaiting analyst action</small></div>
        <div className="sq-stat"><span>Approved labels</span><strong>{approvedLabels}</strong><small>Independent approval complete</small></div>
        <div className="sq-stat"><span>Dataset snapshots</span><strong>{versions.length}</strong><small>Immutable CSV versions</small></div>
      </div>

      <div className="sq-upload-card">
        <div className="sq-upload-icon" aria-hidden="true">↥</div>
        <div className="sq-upload-copy">
          <strong>Ingest a Sentinel-1 SAFE product</strong>
          <span>Upload the original ESA SAFE ZIP. The manifest, annotation XML, measurement TIFF and quick-look are validated before the scene is accepted.</span>
        </div>
        <label className="sq-button sq-button-primary">
          {busy === 'upload' ? 'Validating product…' : 'Choose SAFE ZIP'}
          <input
            type="file"
            accept=".zip,application/zip"
            disabled={Boolean(busy)}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.currentTarget.value = '';
              void handleUpload(file);
            }}
          />
        </label>
      </div>

      <div className="sq-workspace">
        <aside className="sq-scene-queue">
          <div className="sq-panel-heading">
            <div><span className="sq-eyebrow">SCENE LIBRARY</span><h3>Review queue</h3></div>
            <button type="button" className="sq-button sq-button-quiet" onClick={() => void refresh(selectedId)} disabled={loading || Boolean(busy)}>Refresh</button>
          </div>
          {loading && scenes.length === 0 ? <div className="sq-empty">Loading scene library…</div> : null}
          {!loading && scenes.length === 0 ? (
            <div className="sq-empty">
              <strong>No SAFE products yet</strong>
              <span>Upload an original Sentinel-1 SAFE ZIP to begin. No demonstration scenes are inserted.</span>
            </div>
          ) : null}
          <div className="sq-scene-list">
            {scenes.map((scene) => {
              const annotation = scene.latest_annotation;
              return (
                <button
                  type="button"
                  key={scene.scene_id}
                  className={`sq-scene-item ${selectedId === scene.scene_id ? 'is-selected' : ''}`}
                  onClick={() => setSelectedId(scene.scene_id)}
                >
                  <span className="sq-scene-thumb">
                    <img
                      src={`${apiBaseUrl.replace(/\/+$/, '')}/api/model3/sar-quality/scenes/${encodeURIComponent(scene.scene_id)}/preview`}
                      alt=""
                      loading="lazy"
                    />
                  </span>
                  <span className="sq-scene-item-copy">
                    <strong>{scene.metadata.product_id}</strong>
                    <small>{scene.metadata.product_type} · {scene.metadata.instrument_mode ?? 'Mode unknown'} · {scene.metadata.platform}</small>
                    <span className={`sq-state ${annotation?.approved ? 'is-approved' : annotation ? 'is-pending' : 'is-new'}`}>{annotationState(annotation)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        <div className="sq-detail-column">
          {!selectedScene ? (
            <div className="sq-detail-empty">
              <span className="sq-large-icon">⌁</span>
              <h3>Select a Sentinel-1 scene</h3>
              <p>Validated scene previews, metadata and reviewer decisions will appear here.</p>
            </div>
          ) : (
            <>
              <div className="sq-scene-heading">
                <div>
                  <span className="sq-eyebrow">SENTINEL-1 · {selectedScene.metadata.product_type}</span>
                  <h3>{selectedScene.metadata.product_id}</h3>
                  <p>{selectedScene.metadata.platform} · {selectedScene.metadata.instrument_mode ?? 'Instrument mode not supplied'} · {selectedScene.metadata.polarizations.join(' / ') || 'Polarization unknown'}</p>
                </div>
                <span className={`sq-state ${currentAnnotation?.approved ? 'is-approved' : currentAnnotation ? 'is-pending' : 'is-new'}`}>{annotationState(currentAnnotation)}</span>
              </div>

              <div className="sq-preview-card">
                <div className="sq-preview-bar"><span>SAFE quick-look · source preview</span><span>{selectedScene.metadata.width && selectedScene.metadata.height ? `${selectedScene.metadata.width.toLocaleString()} × ${selectedScene.metadata.height.toLocaleString()} px` : 'Dimensions unavailable'}</span></div>
                <img src={previewUrl} alt={`Sentinel-1 SAR quick-look for ${selectedScene.metadata.product_id}`} />
                <div className="sq-preview-caption">The quick-look is for visual inspection only. Model features are extracted from product metadata; image pixels are not treated as calibrated measurements.</div>
              </div>

              <div className="sq-section-card">
                <div className="sq-panel-heading"><div><span className="sq-eyebrow">SOURCE PROVENANCE</span><h3>Product metadata</h3></div></div>
                <div className="sq-metadata-grid">
                  <div><span>Acquisition start</span><strong>{formatDate(selectedScene.metadata.acquisition_start)}</strong></div>
                  <div><span>Acquisition stop</span><strong>{formatDate(selectedScene.metadata.acquisition_stop)}</strong></div>
                  <div><span>Product type</span><strong>{selectedScene.metadata.product_type}</strong></div>
                  <div><span>Polarizations</span><strong>{selectedScene.metadata.polarizations.join(', ') || 'Not supplied'}</strong></div>
                  <div><span>File size</span><strong>{formatBytes(selectedScene.file_size_bytes)}</strong></div>
                  <div><span>Ingested</span><strong>{formatDate(selectedScene.ingested_at)}</strong></div>
                  <div className="sq-metadata-wide"><span>Product SHA-256</span><strong className="sq-mono">{selectedScene.file_sha256}</strong></div>
                </div>
              </div>

              <div className="sq-section-card">
                <div className="sq-panel-heading"><div><span className="sq-eyebrow">MODEL 3 INPUTS</span><h3>Scene quality indicators</h3></div><span className="sq-muted-tag">Unknown values stay unknown</span></div>
                <div className="sq-feature-grid">
                  <div><span>Incidence angle</span><strong>{featureValue(selectedScene.features.incidence_angle_deg, '°')}</strong></div>
                  <div><span>Range spacing</span><strong>{featureValue(selectedScene.features.range_pixel_spacing_m, ' m')}</strong></div>
                  <div><span>Azimuth spacing</span><strong>{featureValue(selectedScene.features.azimuth_pixel_spacing_m, ' m')}</strong></div>
                  <div><span>Polarization count</span><strong>{featureValue(selectedScene.features.polarization_count)}</strong></div>
                  <div><span>Metadata completeness</span><strong>{featureValue(selectedScene.features.metadata_completeness === null ? null : selectedScene.features.metadata_completeness * 100, '%')}</strong></div>
                  <div><span>Acquisition age</span><strong>{featureValue(selectedScene.features.acquisition_age_hours, ' h')}</strong></div>
                  <div><span>Valid pixel fraction</span><strong>{featureValue(selectedScene.features.valid_pixel_fraction)}</strong></div>
                  <div><span>Geolocation RMSE</span><strong>{featureValue(selectedScene.features.geolocation_rmse_m, ' m')}</strong></div>
                  <div><span>Signal-to-noise</span><strong>{featureValue(selectedScene.features.signal_to_noise_db, ' dB')}</strong></div>
                  <div><span>Speckle variability</span><strong>{featureValue(selectedScene.features.speckle_cv)}</strong></div>
                </div>
                <p className="sq-quality-note">{selectedScene.metadata.metadata_note}</p>
              </div>

              <div className="sq-section-card">
                <div className="sq-panel-heading"><div><span className="sq-eyebrow">HUMAN-IN-THE-LOOP</span><h3>Analyst annotation</h3></div></div>
                <p className="sq-auth-note">{modelStatus?.reviewer_auth_note ?? 'Checking reviewer authentication mode.'}</p>
                <div className="sq-form-grid">
                  <label className="sq-field">
                    <span>Analyst handle</span>
                    <input value={reviewerTag} onChange={(event) => setReviewerTag(event.target.value)} placeholder="e.g. analyst-01" maxLength={40} />
                  </label>
                  {modelStatus?.reviewer_auth_enabled ? (
                    <label className="sq-field">
                      <span>Analyst bearer token</span>
                      <input type="password" autoComplete="off" value={reviewerToken} onChange={(event) => setReviewerToken(event.target.value)} placeholder="Configured server token" />
                    </label>
                  ) : null}
                  <label className="sq-field">
                    <span>Scene quality decision</span>
                    <select value={decision} onChange={(event) => setDecision(event.target.value as SarQualityDecision)}>
                      <option value="usable">Usable</option>
                      <option value="unusable">Unusable</option>
                      <option value="needs_more_data">Needs more data</option>
                    </select>
                  </label>
                </div>
                <div className="sq-criteria-list">
                  {CRITERIA.map((item) => (
                    <label key={item.key} className="sq-criteria-row" title={item.help}>
                      <span>{item.label}<small>{item.help}</small></span>
                      <select
                        value={criteria[item.key] ?? ''}
                        onChange={(event) => setCriteria((current) => ({ ...current, [item.key]: event.target.value }))}
                      >
                        <option value="">Not reviewed</option>
                        <option value="true">Verified / pass</option>
                        <option value="false">Failed / not confirmed</option>
                      </select>
                    </label>
                  ))}
                </div>
                <div className="sq-evidence-block">
                  <strong>Evidence references <small>Choose source files used for this decision.</small></strong>
                  {selectedScene.metadata.evidence_files.map((reference) => (
                    <label key={reference} className="sq-evidence-option">
                      <input
                        type="checkbox"
                        checked={evidenceRefs.includes(reference)}
                        onChange={(event) => setEvidenceRefs((current) =>
                          event.target.checked ? [...current, reference] : current.filter((value) => value !== reference),
                        )}
                      />
                      <span>{reference}</span>
                    </label>
                  ))}
                </div>
                <label className="sq-field sq-notes-field">
                  <span>Reviewer rationale</span>
                  <textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} maxLength={2000} placeholder="Record what was inspected, limitations and why this label is appropriate." />
                </label>
                <div className="sq-form-footer">
                  <span>Saving creates a new revision. Previous reviewer decisions remain in the audit history.</span>
                  <button type="button" className="sq-button sq-button-primary" onClick={() => void saveAnnotation()} disabled={Boolean(busy) || !notes.trim()}>
                    {busy === 'annotation' ? 'Saving review…' : 'Save annotation'}
                  </button>
                </div>
              </div>

              {currentAnnotation ? (
                <div className="sq-section-card sq-approval-card">
                  <div className="sq-panel-heading">
                    <div><span className="sq-eyebrow">INDEPENDENT QA</span><h3>Review approval</h3></div>
                    <span className={currentAnnotation.approved ? 'sq-state is-approved' : 'sq-state is-pending'}>{currentAnnotation.approved ? 'Approved' : 'Pending approval'}</span>
                  </div>
                  <div className="sq-annotation-summary">
                    <div><span>Decision</span><strong>{decisionLabel(currentAnnotation.decision)}</strong></div>
                    <div><span>Reviewer</span><strong>{currentAnnotation.reviewer_tag}</strong></div>
                    <div><span>Revision</span><strong>R{currentAnnotation.revision}</strong></div>
                    <div><span>Reviewed at</span><strong>{formatDate(currentAnnotation.reviewed_at)}</strong></div>
                  </div>
                  <p className="sq-review-notes">{currentAnnotation.notes}</p>
                  {!currentAnnotation.approved ? (
                    <div className="sq-form-footer">
                      <div className="sq-approver-fields">
                        <label className="sq-field sq-approver-field">
                          <span>Independent approver handle</span>
                          <input value={approverTag} onChange={(event) => setApproverTag(event.target.value)} placeholder="Different analyst handle" maxLength={40} />
                        </label>
                        {modelStatus?.reviewer_auth_enabled ? (
                          <label className="sq-field sq-approver-field">
                            <span>Approver bearer token</span>
                            <input type="password" autoComplete="off" value={approverToken} onChange={(event) => setApproverToken(event.target.value)} placeholder="Independent analyst token" />
                          </label>
                        ) : null}
                      </div>
                      <button type="button" className="sq-button sq-button-secondary" onClick={() => void approveLatest(currentAnnotation)} disabled={Boolean(busy)}>
                        {busy === 'approve' ? 'Approving…' : 'Approve label'}
                      </button>
                    </div>
                  ) : (
                    <p className="sq-approved-note">Approved by {currentAnnotation.approver_tag} at {formatDate(currentAnnotation.approved_at)}. Eligible for the next dataset snapshot.</p>
                  )}
                </div>
              ) : null}

              {selectedScene.annotations && selectedScene.annotations.length > 0 ? (
                <div className="sq-section-card">
                  <div className="sq-panel-heading"><div><span className="sq-eyebrow">AUDIT TRAIL</span><h3>Annotation history</h3></div></div>
                  <div className="sq-history-list">
                    {selectedScene.annotations.map((annotation) => (
                      <div key={annotation.annotation_id}>
                        <strong>R{annotation.revision} · {decisionLabel(annotation.decision)}</strong>
                        <span>{annotation.reviewer_tag} · {formatDate(annotation.reviewed_at)} · {annotation.approved ? `Approved by ${annotation.approver_tag}` : 'Not approved'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      <div className="sq-section-card sq-dataset-card">
        <div className="sq-panel-heading">
          <div><span className="sq-eyebrow">MODEL 3 TRAINING DATA</span><h3>Approved dataset snapshots</h3></div>
          <button type="button" className="sq-button sq-button-primary" onClick={() => void createExport()} disabled={Boolean(busy)}>
            {busy === 'export' ? 'Building snapshot…' : 'Create dataset snapshot'}
          </button>
        </div>
        <p className="sq-dataset-intro">Only the latest annotation per scene, independently approved by a different analyst, is eligible. Conflicting labels for the same acquisition group are quarantined.</p>
        {versions.length === 0 ? <div className="sq-empty sq-empty-inline">No dataset versions created yet.</div> : (
          <div className="sq-version-list">
            {versions.map((version) => (
              <div className="sq-version-row" key={version.version}>
                <div className="sq-version-title">
                  <strong>Dataset v{version.version}</strong>
                  <span>{formatDate(version.created_at)}</span>
                </div>
                <div className="sq-version-metrics">
                  <span>{version.row_count} rows</span>
                  <span>{version.usable_count} usable</span>
                  <span>{version.unusable_count} unusable</span>
                  <span>{version.group_count} groups</span>
                </div>
                <div className="sq-version-actions">
                  <span className={version.training_ready ? 'sq-state is-approved' : 'sq-state is-pending'}>{version.training_ready ? 'Training ready' : 'Training blocked'}</span>
                  <button type="button" className="sq-button sq-button-quiet" onClick={() => void downloadVersion(version.version)} disabled={Boolean(busy)}>Download CSV</button>
                  {version.training_ready ? (
                    <button type="button" className="sq-button sq-button-secondary" onClick={() => void trainVersion(version.version)} disabled={Boolean(busy)}>
                      {busy === `train-${version.version}` ? 'Training…' : 'Train Model 3'}
                    </button>
                  ) : null}
                </div>
                <small className="sq-version-note">{version.readiness_note}</small>
                <small className="sq-version-hash">SHA-256 · {version.sha256}</small>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
