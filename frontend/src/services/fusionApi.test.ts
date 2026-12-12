import { describe, expect, it, vi } from 'vitest';
import {
  checkMpaPointsApi,
  fetchCombinedReportExport,
  fetchMpaBoundariesApi,
  importAisCsvApi,
  previewAisCsvApi,
  runBackendCorrelationApi,
} from './fusionApi';
import { fetchSarAnalysesApi } from './sarApi';

describe('OceanSentinel Fusion, MPA & Report API client', () => {
  it('previews and imports AIS CSV datasets cleanly', async () => {
    const file = new File(['mmsi,lat,lon\n419000111,12.1,53.1\n'], 'ais.csv', { type: 'text/csv' });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            filename: 'ais.csv',
            total_rows: 1,
            valid_rows: 1,
            rejected_rows: 0,
            duplicate_rows: 0,
            missing_timestamp_count: 1,
            detected_columns: { mmsi: 'mmsi', latitude: 'lat', longitude: 'lon' },
            validation_errors: [],
            validation_warnings: [],
            preview_rows: [{ row_index: 2, mmsi: '419000111', latitude: 12.1, longitude: 53.1 }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            dataset_id: 'ais-abc123',
            name: 'Socotra Test',
            filename: 'ais.csv',
            total_rows: 1,
            valid_rows: 1,
            rejected_rows: 0,
            duplicate_rows: 0,
            missing_timestamp_count: 1,
            detected_columns: { mmsi: 'mmsi', latitude: 'lat', longitude: 'lon' },
            source: 'Test Upload',
            synthetic: false,
            created_at: '2026-12-12T10:00:00Z',
            validation_errors: [],
            validation_warnings: [],
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    try {
      const prev = await previewAisCsvApi('http://127.0.0.1:8000', file);
      expect(prev.valid_rows).toBe(1);
      const imp = await importAisCsvApi('http://127.0.0.1:8000', file, { datasetName: 'Socotra Test' });
      expect(imp.dataset_id).toBe('ais-abc123');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fetches persisted SAR history, runs backend correlation, checks MPAs, and exports reports', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            count: 1,
            analyses: [
              {
                analysis_id: 'sar-1',
                filename: '000001.jpg',
                file_format: 'JPG',
                image_width: 416,
                image_height: 323,
                status: 'completed',
                number_of_detections: 1,
                preview_image_url: '/api/sar/analyses/sar-1/preview',
                detections: [{ id: 'sar-ship-1', confidence: 0.87, bbox: [218, 50, 47, 97], latitude: 12.1, longitude: 53.1 }],
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            correlation_run_id: 'corr-1',
            sar_analysis_id: 'sar-1',
            ais_source_type: 'active_vessels',
            distance_tolerance_km: 15,
            time_tolerance_minutes: 120,
            summary: {
              total_detections: 1,
              matched_consistent: 0,
              unmatched_potential_dark: 1,
              insufficient_data: 0,
              ais_observations_checked: 8,
              unmatched_ais_in_scene_count: 0,
              alerts_created_or_updated: 1,
              mpa_overlap_count: 1,
            },
            created_at: '2026-12-12T10:05:00Z',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            metadata: { available: true, feature_count: 14, source_name: 'UNESCO WHMP' },
            geojson: { type: 'FeatureCollection', features: [] },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            metadata: { available: true, feature_count: 14 },
            results: [{ id: 'p1', available: true, status: 'inside_mpa', inside_mpa: true, near_mpa: true, mpa_name: 'Socotra Archipelago', explanation: 'Inside MPA' }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response('OCEANSENTINEL AI REPORT', { status: 200 }));

    vi.stubGlobal('fetch', fetchMock);
    try {
      const sars = await fetchSarAnalysesApi('http://127.0.0.1:8000');
      expect(sars[0].analysisId).toBe('sar-1');
      expect(sars[0].imageUrl).toBe('http://127.0.0.1:8000/api/sar/analyses/sar-1/preview');

      const corr = await runBackendCorrelationApi('http://127.0.0.1:8000', {
        sar_analysis_id: 'sar-1',
        distance_tolerance_km: 15,
        time_tolerance_minutes: 120,
        mpa_buffer_km: 25,
      });
      expect(corr.summary.unmatched_potential_dark).toBe(1);

      const mpa = await fetchMpaBoundariesApi('http://127.0.0.1:8000');
      expect(mpa.metadata.feature_count).toBe(14);

      const chk = await checkMpaPointsApi('http://127.0.0.1:8000', [{ id: 'p1', latitude: 12.1, longitude: 53.1 }]);
      expect(chk.results[0].inside_mpa).toBe(true);

      const rpt = await fetchCombinedReportExport('http://127.0.0.1:8000', {
        format: 'txt',
        sarAnalysisId: 'sar-1',
      });
      expect(rpt.content).toContain('OCEANSENTINEL');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
