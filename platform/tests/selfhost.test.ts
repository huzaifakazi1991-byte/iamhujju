import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adapterForProvider } from '@/lib/gateway/registry';
import { selfHostedAdapter } from '@/lib/gateway/selfhost';
import { GatewayError } from '@/lib/gateway/types';

const BASE = 'http://worker:8000/v1';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('adapterForProvider', () => {
  it('routes selfhost provider names to the self-hosted adapter', () => {
    expect(adapterForProvider('selfhost')).toBe(selfHostedAdapter);
    expect(adapterForProvider('self-hosted')).toBe(selfHostedAdapter);
    expect(adapterForProvider('GPU-Worker')).toBe(selfHostedAdapter);
  });
});

describe('selfHostedAdapter.streamChat (connection test)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('pings the worker health endpoint and reports back', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true, engine: 'comfyui', gpu: 'rtx-4090', jobs_active: 2 }));
    vi.stubGlobal('fetch', fetchMock);

    const events: string[] = [];
    for await (const ev of selfHostedAdapter.streamChat!({ model: 'wan-2.2-t2v', messages: [{ role: 'user', content: 'Reply with the single word: pong' }], baseUrl: BASE }, 'shared-key')) {
      events.push(ev.type);
      if (ev.type === 'delta') expect(ev.text).toContain('wan-2.2-t2v');
      if (ev.type === 'delta') expect(ev.text).toContain('rtx-4090');
    }
    expect(events).toEqual(['delta', 'usage']);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}/health`);
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('shared-key');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer shared-key');
  });

  it('raises an auth error when the worker rejects the key', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ detail: 'invalid worker key' }, 401)));
    await expect(async () => {
      for await (const _ of selfHostedAdapter.streamChat!({ model: 'm', messages: [{ role: 'user', content: 'pong' }], baseUrl: BASE }, 'bad-key')) {
        void _;
      }
    }).rejects.toMatchObject({ status: 401 });
  });

  it('requires a base URL', async () => {
    await expect(async () => {
      for await (const _ of selfHostedAdapter.streamChat!({ model: 'm', messages: [{ role: 'user', content: 'pong' }], baseUrl: null }, null)) {
        void _;
      }
    }).rejects.toMatchObject({ status: 400 });
  });
});

describe('selfHostedAdapter.generateImage (submit-then-poll)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function awaitPolling(promise: Promise<unknown>): Promise<{ ok: boolean; value: unknown } | null> {
    let settled: { ok: boolean; value: unknown } | null = null;
    const tracked = promise.then(
      (v) => { settled = { ok: true, value: v }; },
      (e) => { settled = { ok: false, value: e }; },
    );
    for (let i = 0; i < 20 && !settled; i++) {
      await vi.advanceTimersByTimeAsync(2_000);
    }
    await tracked;
    return settled;
  }

  it('submits, polls until completed, and returns the output URL', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ job_id: 'job_1' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'job_1', status: 'queued' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'job_1', status: 'processing' }))
      .mockResolvedValue(jsonResponse({ id: 'job_1', status: 'completed', outputs: ['https://cdn.example/out.png'] }));
    vi.stubGlobal('fetch', fetchMock);

    const settled = await awaitPolling(
      selfHostedAdapter.generateImage!({ model: 'wan-2.2-t2v', prompt: 'a river', kind: 'video', baseUrl: BASE }, 'key'),
    );
    expect(settled?.ok).toBe(true);
    expect(settled?.value).toEqual({ url: 'https://cdn.example/out.png', kind: 'video', note: expect.stringContaining('self-hosted') });
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe(`${BASE}/generate`);
    expect((fetchMock.mock.calls[3] as unknown[])[0]).toBe(`${BASE}/jobs/job_1`);
  });

  it('surfaces the worker error when a job fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ job_id: 'job_2' }))
        .mockResolvedValue(jsonResponse({ id: 'job_2', status: 'failed', error: 'CUDA out of memory' })),
    );
    const settled = await awaitPolling(
      selfHostedAdapter.generateImage!({ model: 'wan-2.2-t2v', prompt: 'a river', kind: 'video', baseUrl: BASE }, 'key'),
    );
    expect(settled?.ok).toBe(false);
    const err = settled?.value as GatewayError;
    expect(err).toBeInstanceOf(GatewayError);
    expect(err.status).toBe(502);
    expect(err.message).toContain('CUDA out of memory');
  });
});
