import { describe, expect, it, vi } from 'vitest';
import {
  analyzeSarImageApi,
  DEFAULT_SAR_FORMATS,
  parseBoundsInputs,
  validateSarFile,
} from './sarApi';

describe('SAR upload validation and API client', () => {
  it('rejects .SAFE archives with clear explanation and validates supported formats', () => {
    const safeFile = new File(['abc'], 'S1A_IW_GRDH_1SDV.SAFE.zip', { type: 'application/zip' });
    const resSafe = validateSarFile(safeFile);
    expect(resSafe.valid).toBe(false);
    expect(resSafe.error).toContain('.SAFE');

    const badExt = new File(['abc'], 'notes.txt', { type: 'text/plain' });
    expect(validateSarFile(badExt).valid).toBe(false);

    const emptyTif = new File([], 'scene.tiff', { type: 'image/tiff' });
    expect(validateSarFile(emptyTif).valid).toBe(false);

    const validPng = new File(['pngbytes'], 'sar_patch.png', { type: 'image/png' });
    expect(validateSarFile(validPng, DEFAULT_SAR_FORMATS).valid).toBe(true);
  });

  it('validates bounding box inputs properly', () => {
    expect(parseBoundsInputs({ minLat: '', minLon: '', maxLat: '', maxLon: '' })).toEqual({});
    expect(parseBoundsInputs({ minLat: '5', minLon: '', maxLat: '10', maxLon: '80' }).error).toBeTruthy();
    expect(parseBoundsInputs({ minLat: '10', minLon: '70', maxLat: '5', maxLon: '80' }).error).toBeTruthy();
    expect(parseBoundsInputs({ minLat: '6.7', minLon: '79.5', maxLat: '7.2', maxLon: '80.1' }).bounds).toEqual({
      minLat: 6.7,
      minLon: 79.5,
      maxLat: 7.2,
      maxLon: 80.1,
    });
  });

  it('throws clear error when SAR API URL is not configured and parses valid SAR API response', async () => {
    const file = new File(['abc'], 'sar.png', { type: 'image/png' });
    await expect(
      analyzeSarImageApi(
        { baseUrl: '', analyzePath: '/api/sar/analyze', supportedExtensions: DEFAULT_SAR_FORMATS, maxFileSizeBytes: 1024 * 1024 },
        { file, previewDataUrl: 'data:image/png;base64,abc', metadata: { fileFormat: 'PNG', fileName: 'sar.png', fileSizeBytes: 3 } },
      ),
    ).rejects.toThrow('not configured');

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          analysis_id: 'sar-99',
          status: 'completed',
          number_of_detections: 1,
          detections: [{ id: 'det-1', confidence: 0.91, bbox: [12, 24, 30, 32], latitude: 6.9, longitude: 79.8 }],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      const result = await analyzeSarImageApi(
        { baseUrl: 'http://127.0.0.1:8000', analyzePath: '/api/sar/analyze', supportedExtensions: DEFAULT_SAR_FORMATS, maxFileSizeBytes: 1024 * 1024 },
        { file, previewDataUrl: 'data:image/png;base64,abc', metadata: { fileFormat: 'PNG', fileName: 'sar.png', fileSizeBytes: 3 } },
      );
      expect(result.analysisId).toBe('sar-99');
      expect(result.isDemo).toBe(false);
      expect(result.detections[0].latitude).toBe(6.9);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
