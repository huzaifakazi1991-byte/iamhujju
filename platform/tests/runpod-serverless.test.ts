import { afterEach, describe, expect, it, vi } from 'vitest';
import { adapterForProvider } from '@/lib/gateway/registry';
import { outputUrlFromRunpod, runpodServerlessAdapter } from '@/lib/gateway/runpod-serverless';
import { GatewayError } from '@/lib/gateway/types';

const BASE = 'https://api.runpod.ai/v2/abc123test';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('adapterForProvider', () => {
  it('routes serverless provider kinds to the RunPod serverless adapter', () => {
    expect(adapterForProvider('runpod-serverless')).toBe(runpodServerlessAdapter);
    expect(adapterForProvider('Serverless')).toBe(runpodServerlessAdapter);
  });
});

describe('runpodServerlessAdapter.streamChat (connection test)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('pings the endpoint health route and reports queue state', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ jobs: { completed: 4, in_queue: 1, in_progress: 2, failed: 0 }, workers: 1 }));
    vi.stubGlobal('fetch', fetchMock);

    const events: string[] = [];
    for await (const ev of runpodServerlessAdapter.streamChat!({ model: 'wan-2.2-t2v', messages: [{ role: 'user', content: 'Reply with the single word: pong' }], baseUrl: BASE }, 'rpa_key')) {
      events.push(ev.type);
      if (ev.type === 'delta') expect(ev.text).toContain('wan-2.2-t2v');
    }
    expect(events).toEqual(['delta', 'usage']);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}/health`);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer rpa_key');
  });

  it('rejects a base URL that is not a RunPod v2 endpoint', async () => {
    await expect(async () => {
      for await (const _ of runpodServerlessAdapter.streamChat!({ model: 'm', messages: [{ role: 'user', content: 'pong' }], baseUrl: 'https://example.com' }, null)) {
        void _;
      }
    }).rejects.toMatchObject({ status: 400 });
  });
});

describe('runpodServerlessAdapter.generateImage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('submits to /run, polls /status, and returns the output URL', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ id: 'job-1', status: 'IN_QUEUE' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'job-1', status: 'IN_PROGRESS' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'job-1', status: 'COMPLETED', output: { output_url: 'https://cdn.example.com/v.mp4' } }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await runpodServerlessAdapter.generateImage!({ model: 'wan-2.2-t2v', prompt: 'test', kind: 'video', baseUrl: BASE }, 'rpa_key');
    expect(result).toMatchObject({ url: 'https://cdn.example.com/v.mp4', kind: 'video' });
    const [runUrl, runInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(runUrl).toBe(`${BASE}/run`);
    expect(JSON.parse(String(runInit.body))).toEqual({ input: { model: 'wan-2.2-t2v', prompt: 'test', kind: 'video' } });
    expect((fetchMock.mock.calls[1] as unknown[])[0]).toBe(`${BASE}/status/job-1`);
  });

  it('throws the worker error message when the render fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ id: 'job-2', status: 'IN_QUEUE' }))
        .mockResolvedValueOnce(jsonResponse({ id: 'job-2', status: 'FAILED', error: 'CUDA out of memory' })),
    );
    await expect(
      runpodServerlessAdapter.generateImage!({ model: 'flux-schnell', prompt: 'x', kind: 'image', baseUrl: BASE }, 'rpa_key'),
    ).rejects.toMatchObject({ status: 502, message: 'CUDA out of memory' });
  });

  it('surfaces a 401 from RunPod as an auth error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: 'unauthorized' }, 401)));
    await expect(
      runpodServerlessAdapter.generateImage!({ model: 'flux-schnell', prompt: 'x', kind: 'image', baseUrl: BASE }, 'bad'),
    ).rejects.toMatchObject({ status: 401 });
  });
});

describe('outputUrlFromRunpod', () => {
  it('normalizes the common RunPod output shapes', () => {
    expect(outputUrlFromRunpod('https://x/y.png')).toBe('https://x/y.png');
    expect(outputUrlFromRunpod(['https://x/y.mp4'])).toBe('https://x/y.mp4');
    expect(outputUrlFromRunpod({ output_url: 'https://x/z.mp4' })).toBe('https://x/z.mp4');
    expect(outputUrlFromRunpod({ images: [] })).toBeNull();
    expect(outputUrlFromRunpod(null)).toBeNull();
  });
});
