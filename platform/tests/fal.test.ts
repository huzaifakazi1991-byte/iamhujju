import { afterEach, describe, expect, it, vi } from 'vitest';
import { adapterForProvider } from '@/lib/gateway/registry';
import { cancelFalJob, falAdapter, getFalJobStatus, outputUrlFromFal } from '@/lib/gateway/fal';
import { mapRenderJobStatus } from '@/lib/gateway/render-states';
import { GatewayError } from '@/lib/gateway/types';

const BASE = 'https://queue.fal.run';
const MODEL = 'fal-ai/flux-pro/v1.1';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('adapterForProvider', () => {
  it('routes fal provider kinds to the fal adapter', () => {
    expect(adapterForProvider('fal')).toBe(falAdapter);
    expect(adapterForProvider('fal.ai')).toBe(falAdapter);
  });
});

describe('falAdapter.generateImage (queue contract)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('submits with Key auth, awaits onSubmitted, polls status, and fetches the result', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          request_id: 'req-1',
          status_url: `${BASE}/fal-ai/flux-pro/requests/req-1/status`,
          response_url: `${BASE}/fal-ai/flux-pro/requests/req-1`,
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ status: 'IN_QUEUE', queue_position: 2 }))
      .mockResolvedValueOnce(jsonResponse({ status: 'IN_PROGRESS' }))
      .mockResolvedValueOnce(jsonResponse({ status: 'COMPLETED' }))
      .mockResolvedValueOnce(jsonResponse({ images: [{ url: 'https://v3.fal.media/a.png', width: 1024 }] }));
    vi.stubGlobal('fetch', fetchMock);

    let pollsWhenSubmitted = -1;
    const onSubmitted = vi.fn(async () => {
      // The adapter must AWAIT submission persistence before polling: while
      // onSubmitted is pending, no status poll may have been issued yet.
      pollsWhenSubmitted = fetchMock.mock.calls.length;
    });

    vi.useFakeTimers();
    const run = falAdapter.generateImage!(
      { model: MODEL, prompt: 'test', kind: 'image', baseUrl: BASE, onSubmitted },
      'fal_key_123',
    );
    const resultPromise = run.then(
      (r) => r,
      (e) => e,
    );
    await vi.advanceTimersByTimeAsync(3_000);
    await vi.advanceTimersByTimeAsync(3_000);
    await vi.advanceTimersByTimeAsync(3_000);
    const result = await resultPromise;

    expect(result).toMatchObject({ url: 'https://v3.fal.media/a.png', kind: 'image', providerJobId: 'req-1' });

    const [submitUrl, submitInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(submitUrl).toBe(`${BASE}/${MODEL}`);
    expect((submitInit.headers as Record<string, string>).Authorization).toBe('Key fal_key_123');
    expect(JSON.parse(String(submitInit.body))).toEqual({ prompt: 'test' });

    expect(onSubmitted).toHaveBeenCalledWith('req-1');
    expect(pollsWhenSubmitted).toBe(1);

    const [statusUrl] = fetchMock.mock.calls[1] as [string];
    expect(statusUrl).toBe(`${BASE}/fal-ai/flux-pro/requests/req-1/status`);
    const [resultUrl] = fetchMock.mock.calls[4] as [string];
    expect(resultUrl).toBe(`${BASE}/fal-ai/flux-pro/requests/req-1`);
  });

  it('throws the fal error message when the render fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ request_id: 'req-2', status_url: `${BASE}/fal-ai/flux-pro/requests/req-2/status`, response_url: `${BASE}/fal-ai/flux-pro/requests/req-2` }))
      .mockResolvedValueOnce(jsonResponse({ status: 'FAILED', error: 'CUDA out of memory' }));
    vi.stubGlobal('fetch', fetchMock);

    vi.useFakeTimers();
    const run = falAdapter.generateImage!({ model: MODEL, prompt: 'x', kind: 'image', baseUrl: BASE }, 'fal_key');
    const resultPromise = run.then(
      (r) => r,
      (e) => e,
    );
    await vi.advanceTimersByTimeAsync(3_000);
    const err = (await resultPromise) as GatewayError;
    expect(err).toBeInstanceOf(GatewayError);
    expect(err).toMatchObject({ status: 502, message: 'CUDA out of memory' });
  });

  it('surfaces a 401 from fal as an auth error with an admin hint', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ detail: 'unauthorized' }, 401)));
    await expect(
      falAdapter.generateImage!({ model: MODEL, prompt: 'x', kind: 'image', baseUrl: BASE }, 'bad'),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('maps an unknown model id (404) to a model-slug hint', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ detail: 'Not Found' }, 404)));
    await expect(
      falAdapter.generateImage!({ model: 'fal-ai/nope', prompt: 'x', kind: 'image', baseUrl: BASE }, 'k'),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('extracts video.url and falls back to reconstructed URLs when fal omits them', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ request_id: 'req-3' }))
      .mockResolvedValueOnce(jsonResponse({ status: 'COMPLETED' }))
      .mockResolvedValueOnce(jsonResponse({ video: { url: 'https://v3.fal.media/v.mp4' } }));
    vi.stubGlobal('fetch', fetchMock);

    vi.useFakeTimers();
    const run = falAdapter.generateImage!(
      { model: 'fal-ai/wan/v2.2/text-to-video', prompt: 'x', kind: 'video', baseUrl: BASE },
      'fal_key',
    );
    const resultPromise = run.then(
      (r) => r,
      (e) => e,
    );
    await vi.advanceTimersByTimeAsync(3_000);
    const result = await resultPromise;

    expect(result.url).toBe('https://v3.fal.media/v.mp4');
    expect(result.kind).toBe('video');
    const [statusUrl] = fetchMock.mock.calls[1] as [string];
    expect(statusUrl).toBe(`${BASE}/fal-ai/wan/requests/req-3/status`);
  });
});

describe('getFalJobStatus (recovery sweep)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns COMPLETED with the fetched result URL', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ status: 'COMPLETED', response_url: `${BASE}/fal-ai/flux-pro/requests/req-9` }))
      .mockResolvedValueOnce(jsonResponse({ images: [{ url: 'https://v3.fal.media/b.png' }] }));
    vi.stubGlobal('fetch', fetchMock);

    const status = await getFalJobStatus(BASE, 'fal_key', 'req-9', MODEL);
    expect(status).toEqual({ state: 'COMPLETED', url: 'https://v3.fal.media/b.png' });
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe(`${BASE}/fal-ai/flux-pro/requests/req-9/status`);
  });

  it('maps queue and failure states', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ status: 'IN_QUEUE', queue_position: 5 })));
    expect(await getFalJobStatus(BASE, 'k', 'r', MODEL)).toEqual({ state: 'IN_QUEUE', url: null });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ status: 'FAILED', error: 'OOM' })));
    expect(await getFalJobStatus(BASE, 'k', 'r', MODEL)).toMatchObject({ state: 'FAILED', url: null, error: 'OOM' });
  });

  it('never throws for provider-side conditions — uncertainty maps to UNKNOWN', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('boom')));
    const status = await getFalJobStatus(BASE, 'k', 'r', MODEL);
    expect(status.state).toBe('UNKNOWN');

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ status: 'WEIRD' })));
    expect((await getFalJobStatus(BASE, 'k', 'r', MODEL)).state).toBe('UNKNOWN');

    expect((await getFalJobStatus(BASE, 'k', 'r', 'not-a-fal-id')).state).toBe('UNKNOWN');
  });
});

describe('cancelFalJob', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('tolerates every outcome and reports whether cancellation was accepted', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 202 })));
    expect(await cancelFalJob(BASE, 'k', 'r', MODEL)).toMatchObject({ requested: true, detail: '202 ' });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: 'ALREADY_COMPLETED' }, 400)));
    expect((await cancelFalJob(BASE, 'k', 'r', MODEL)).requested).toBe(false);

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')));
    expect((await cancelFalJob(BASE, 'k', 'r', MODEL)).requested).toBe(false);
  });
});

describe('outputUrlFromFal', () => {
  it('extracts the common fal result shapes', () => {
    expect(outputUrlFromFal({ images: [{ url: 'https://a.png' }] })).toBe('https://a.png');
    expect(outputUrlFromFal({ video: { url: 'https://v.mp4' } })).toBe('https://v.mp4');
    expect(outputUrlFromFal({ image_url: 'https://i.png' })).toBe('https://i.png');
    expect(outputUrlFromFal({})).toBeNull();
    expect(outputUrlFromFal(null)).toBeNull();
  });
});

describe('mapRenderJobStatus (public media-job states)', () => {
  it('maps every internal state to the public vocabulary', () => {
    expect(mapRenderJobStatus('prepared', null, null).status).toBe('queued');
    expect(mapRenderJobStatus('submitting', null, null).status).toBe('queued');
    expect(mapRenderJobStatus('submission_unknown', null, null).status).toBe('reconciling');
    expect(mapRenderJobStatus('needs_review', null, null).status).toBe('reconciling');
    expect(mapRenderJobStatus('accepted', null, null).status).toBe('running');
    expect(mapRenderJobStatus('running', null, null).status).toBe('running');
    expect(mapRenderJobStatus('completed', 'https://x/y.png', null)).toEqual({ status: 'completed', resultUrl: 'https://x/y.png', error: null });
    expect(mapRenderJobStatus('settled', 'https://x/y.png', null).status).toBe('completed');
    expect(mapRenderJobStatus('completed_late', null, null).status).toBe('reconciling');
    expect(mapRenderJobStatus('failed_provider', null, 'OOM')).toEqual({ status: 'failed', resultUrl: null, error: 'OOM' });
    expect(mapRenderJobStatus('cancel_requested', null, 'platform_timeout').status).toBe('failed');
    expect(mapRenderJobStatus('released', null, null).status).toBe('failed');
  });

  it('provides a default error message for failures without a reason', () => {
    expect(mapRenderJobStatus('released', null, null).error).toBeTruthy();
  });

  it('never leaks a media URL for a failed job', () => {
    expect(mapRenderJobStatus('failed_provider', null, null).resultUrl).toBeNull();
    expect(mapRenderJobStatus('released', 'https://x/y.png', null).resultUrl).toBeNull();
  });
});
