import { useEffect, useState } from 'react';
import {
  fetchAisDatasetRecordsApi,
  importAisCsvApi,
  previewAisCsvApi,
} from '../../services/fusionApi';
import type { AisArchiveRecord, AisCsvPreviewResponse, AisDatasetSummary } from '../../types';
import { DataTable, type TableColumn } from '../ui/DataTable';
import { StatusBadge } from '../ui/StatusBadge';
import { fmtPos, fmtUtc } from '../../format';

interface AisCsvImportPanelProps {
  apiBaseUrl: string;
  datasets: AisDatasetSummary[];
  onDatasetsChanged: (datasets: AisDatasetSummary[], selectedId?: string) => void;
}

export function AisCsvImportPanel({
  apiBaseUrl,
  datasets,
  onDatasetsChanged,
}: AisCsvImportPanelProps) {
  const [file, setFile] = useState<File | null>(null);
  const [datasetName, setDatasetName] = useState('');
  const [sourceLabel, setSourceLabel] = useState('Historical AIS CSV Archive');
  const [synthetic, setSynthetic] = useState(false);

  const [previewBusy, setPreviewBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<AisCsvPreviewResponse | null>(null);
  const [importSummary, setImportSummary] = useState<string>('');

  const [activeDatasetId, setActiveDatasetId] = useState<string>(datasets[0]?.dataset_id ?? '');
  const [records, setRecords] = useState<AisArchiveRecord[]>([]);
  const [recordsBusy, setRecordsBusy] = useState(false);

  useEffect(() => {
    if (!activeDatasetId && datasets.length > 0) {
      setActiveDatasetId(datasets[0].dataset_id);
    }
  }, [datasets, activeDatasetId]);

  useEffect(() => {
    if (!apiBaseUrl || !activeDatasetId) {
      setRecords([]);
      return;
    }
    let cancelled = false;
    setRecordsBusy(true);
    fetchAisDatasetRecordsApi(apiBaseUrl, activeDatasetId, 250)
      .then((res) => {
        if (!cancelled) setRecords(res.records);
      })
      .catch(() => {
        if (!cancelled) setRecords([]);
      })
      .finally(() => {
        if (!cancelled) setRecordsBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, activeDatasetId]);

  const handlePreview = async (selected: File) => {
    setFile(selected);
    setError('');
    setImportSummary('');
    setPreview(null);
    if (!apiBaseUrl.trim()) {
      setError('Backend API URL (VITE_MARITIME_API_URL) is required to validate AIS CSV files.');
      return;
    }
    if (!datasetName.trim()) {
      setDatasetName(selected.name.replace(/\.csv$/i, ''));
    }
    setPreviewBusy(true);
    try {
      const res = await previewAisCsvApi(apiBaseUrl, selected);
      setPreview(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AIS CSV preview failed.');
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!file || !apiBaseUrl.trim()) return;
    setImportBusy(true);
    setError('');
    setImportSummary('');
    try {
      const imported = await importAisCsvApi(apiBaseUrl, file, {
        datasetName: datasetName.trim() || file.name,
        source: sourceLabel.trim() || 'Historical AIS CSV Archive',
        synthetic,
      });
      setImportSummary(
        `Imported "${imported.name}" (${imported.valid_rows} valid row(s) persisted, ` +
          `${imported.rejected_rows} rejected, ${imported.duplicate_rows} duplicate(s) skipped).`,
      );
      setActiveDatasetId(imported.dataset_id);
      const nextList = [imported, ...datasets.filter((d) => d.dataset_id !== imported.dataset_id)];
      onDatasetsChanged(nextList, imported.dataset_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AIS CSV import failed.');
    } finally {
      setImportBusy(false);
    }
  };

  const columns: TableColumn<AisArchiveRecord>[] = [
    {
      key: 'vessel',
      header: 'Vessel / MMSI',
      render: (r) => (
        <div className="os-cell-stack">
          <strong>{r.vessel_name ?? 'Unnamed Vessel'}</strong>
          <small className="os-mono">
            MMSI: {r.mmsi ?? '—'} {r.vessel_type ? `· ${r.vessel_type}` : ''}
          </small>
        </div>
      ),
    },
    {
      key: 'pos',
      header: 'Coordinates',
      render: (r) => <span className="os-mono">{fmtPos(r.latitude, r.longitude)}</span>,
    },
    {
      key: 'time',
      header: 'Observed (UTC)',
      render: (r) =>
        r.observed_at ? <span>{fmtUtc(r.observed_at)}</span> : <span className="muted">Missing</span>,
    },
    {
      key: 'kin',
      header: 'Speed / Course',
      render: (r) => (
        <span className="os-mono">
          {r.speed_knots !== null && r.speed_knots !== undefined ? `${r.speed_knots} kn` : '—'} ·{' '}
          {r.course_deg !== null && r.course_deg !== undefined ? `${r.course_deg}°` : '—'}
        </span>
      ),
    },
    {
      key: 'mpa',
      header: 'MPA Context',
      render: (r) =>
        r.inside_mpa ? (
          <StatusBadge label={`Inside ${r.mpa_name ?? 'MPA'}`} tone="warning" />
        ) : (
          <span className="muted">Outside</span>
        ),
    },
  ];

  return (
    <section className="os-card" aria-label="AIS CSV archive import">
      <div className="os-card-head">
        <div>
          <h3>Historical AIS CSV Archive Import</h3>
          <p>
            Accepted format: <code>.csv</code> (UTF-8). Required coordinates: <code>latitude</code>/<code>lat</code>{' '}
            and <code>longitude</code>/<code>lon</code>/<code>lng</code>. Supported optional columns:{' '}
            <code>mmsi</code>, <code>vessel_name</code>/<code>shipname</code>,{' '}
            <code>timestamp</code>/<code>basedatetime</code>/<code>observed_at</code>,{' '}
            <code>speed</code>/<code>sog</code>, <code>course</code>/<code>cog</code>, <code>imo</code>,{' '}
            <code>vessel_type</code>.
          </p>
        </div>
        <StatusBadge label={`${datasets.length} persisted dataset(s)`} tone="info" />
      </div>

      <div className="os-form-grid">
        <label className="os-field">
          Select AIS CSV File
          <input
            type="file"
            accept=".csv,text/csv"
            disabled={previewBusy || importBusy}
            onChange={(e) => {
              const chosen = e.target.files?.[0];
              if (chosen) void handlePreview(chosen);
            }}
          />
        </label>
        <label className="os-field">
          Dataset Name
          <input
            value={datasetName}
            onChange={(e) => setDatasetName(e.target.value)}
            placeholder="e.g. Indian Ocean Nov 2026 AIS"
          />
        </label>
        <label className="os-field">
          Source Label
          <input
            value={sourceLabel}
            onChange={(e) => setSourceLabel(e.target.value)}
            placeholder="Historical AIS CSV Archive"
          />
        </label>
        <label className="os-check-inline">
          <input
            type="checkbox"
            checked={synthetic}
            onChange={(e) => setSynthetic(e.target.checked)}
          />
          Mark dataset as synthetic / illustrative
        </label>
      </div>

      {previewBusy ? <p className="os-inline-note">Validating and previewing CSV rows…</p> : null}
      {error ? (
        <div className="os-error-banner" role="alert">
          {error}
        </div>
      ) : null}
      {importSummary ? (
        <div className="os-callout-note" role="status">
          <strong>Import Complete:</strong> {importSummary}
        </div>
      ) : null}

      {preview && (
        <div className="os-callout-note">
          <div className="os-card-head">
            <div>
              <strong>Validation Preview — {preview.filename}</strong>
              <p>
                Total rows: <strong>{preview.total_rows}</strong> · Valid:{' '}
                <strong>{preview.valid_rows}</strong> · Rejected:{' '}
                <strong>{preview.rejected_rows}</strong> · Duplicates skipped:{' '}
                <strong>{preview.duplicate_rows}</strong> · Missing timestamps:{' '}
                <strong>{preview.missing_timestamp_count}</strong>
              </p>
            </div>
            <button
              type="button"
              className="os-btn-primary"
              disabled={importBusy || preview.valid_rows === 0}
              onClick={() => void handleConfirmImport()}
            >
              {importBusy ? 'Importing to SQLite…' : `Confirm Import (${preview.valid_rows} rows)`}
            </button>
          </div>

          <p>
            <small>
              Mapped columns:{' '}
              {Object.entries(preview.detected_columns)
                .map(([k, v]) => `${k} ← ${v}`)
                .join(' · ')}
            </small>
          </p>

          {preview.validation_errors.length > 0 && (
            <div className="os-error-banner">
              <strong>Rejected Rows ({preview.validation_errors.length})</strong>
              <ul className="os-bullet-list">
                {preview.validation_errors.slice(0, 8).map((errLine, idx) => (
                  <li key={idx}>{errLine}</li>
                ))}
              </ul>
            </div>
          )}

          {preview.preview_rows.length > 0 && (
            <div style={{ marginTop: '0.6rem', overflowX: 'auto' }}>
              <table className="os-data-table">
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>MMSI</th>
                    <th>Vessel</th>
                    <th>Coordinates</th>
                    <th>Observed (UTC)</th>
                    <th>Speed / Course</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.preview_rows.slice(0, 8).map((r) => (
                    <tr key={r.row_index}>
                      <td className="os-mono">{r.row_index}</td>
                      <td className="os-mono">{r.mmsi ?? '—'}</td>
                      <td>{r.vessel_name ?? '—'}</td>
                      <td className="os-mono">{fmtPos(r.latitude, r.longitude)}</td>
                      <td>{r.observed_at ? fmtUtc(r.observed_at) : 'Missing'}</td>
                      <td className="os-mono">
                        {r.speed_knots ?? '—'} kn · {r.course_deg ?? '—'}°
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {datasets.length > 0 && (
        <div style={{ marginTop: '0.9rem' }}>
          <div className="os-card-head">
            <div>
              <strong>Inspect Persisted AIS Archive</strong>
              <p>Stored in SQLite; available for SAR–AIS correlation across reloads</p>
            </div>
            <select
              value={activeDatasetId}
              onChange={(e) => setActiveDatasetId(e.target.value)}
              aria-label="Select persisted AIS dataset"
            >
              {datasets.map((d) => (
                <option key={d.dataset_id} value={d.dataset_id}>
                  {d.name} ({d.valid_rows} valid / {d.rejected_rows} rejected)
                </option>
              ))}
            </select>
          </div>
          {recordsBusy ? (
            <p className="os-inline-note">Loading persisted AIS records…</p>
          ) : (
            <DataTable
              columns={columns}
              rows={records.slice(0, 50)}
              rowKey={(r) => r.id}
              emptyMessage="No persisted records in this AIS dataset."
            />
          )}
        </div>
      )}
    </section>
  );
}
