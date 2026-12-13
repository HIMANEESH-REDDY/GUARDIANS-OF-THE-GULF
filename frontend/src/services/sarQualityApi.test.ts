import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSarQualityScenes, fetchSarQualityVersions } from './sarQualityApi';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SAR quality collection API', () => {
  it('keeps collection state as arrays when an older or partial API omits collection fields', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ count: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchSarQualityScenes('http://localhost:8000')).resolves.toEqual([]);
    await expect(fetchSarQualityVersions('http://localhost:8000')).resolves.toEqual([]);
  });
});
