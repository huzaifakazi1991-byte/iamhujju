import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImageRequest } from '../src/lib/gateway/types';

/**
 * Defect D — submission persistence must be AWAITED by every adapter before
 * completion polling can proceed, and persistence failures must propagate.
 *
 * A provider can complete in seconds; the provider job id must be durably
 * committed before the completed-state transition and settlement run.
 */

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn() }));

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status < 400, status, statusText: status === 200 ? 'OK' : 'ERR', json: async () => body } as unknown as Response;
}

async function flush(): Promise<void> {
  // Works under fake timers (advanceTimersByTimeAsync also flushes microtasks).
  await vi.advanceTimersByTimeAsync(0);
}

const RUNPOD_BASE = 'https://api.runpod.ai/v2/ep123abc';

beforeEach(() => {
  fetchMock.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('runpod-serverless adapter — onSubmitted is awaited before polling', () => {
  it('does not poll /status until the onSubmitted promise resolves', async () => {
    vi.useFakeTimers();
    const { runpodServerlessAdapter } = await import('../src/lib/gateway/runpod-serverless');
    const order: string[] = [];
    let resolveSubmitted!: () => void;
    const submitted = new Promise<void>((r) => { resolveSubmitted = r; });

    fetchMock.mockImplementation(async (url: string | URL) => {
      const u = String(url);
      if (u.endsWith('/run')) { order.push('run'); return jsonResponse({ id: 'rp_job_1' }); }
      if (u.includes('/status/')) { order.push('status'); return jsonResponse({ status: 'COMPLETED', output: 'https://cdn.example/out.png' }); }
      throw new Error(`unexpected fetch ${u}`);
    });

    const req: ImageRequest = {
      model: 'flux-schnell', prompt: 'p', kind: 'image', baseUrl: RUNPOD_BASE,
      onSubmitted: async () => {
        order.push('onSubmitted:wait');
        await submitted;
        order.push('onSubmitted:done');
      },
    };

    const promise = runpodServerlessAdapter.generateImage!(req, null, undefined);

    // Let the /run fetch settle; the adapter is now blocked awaiting onSubmitted.
    await flush();
    await flush();
    expect(order).toEqual(['run', 'onSubmitted:wait']);

    // Even after the poll timer would have fired, NO /status call happens
    // while submission persistence is still pending.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(order).toEqual(['run', 'onSubmitted:wait']);

    resolveSubmitted();
    await vi.advanceTimersByTimeAsync(10_000);
    const result = await promise;

    expect(order).toEqual(['run', 'onSubmitted:wait', 'onSubmitted:done', 'status']);
    expect(result.url).toBe('https://cdn.example/out.png');
    expect(result.providerJobId).toBe('rp_job_1');
  });

  it('propagates an onSubmitted persistence failure instead of swallowing it', async () => {
    const { runpodServerlessAdapter } = await import('../src/lib/gateway/runpod-serverless');
    fetchMock.mockImplementation(async (url: string | URL) => {
      if (String(url).endsWith('/run')) return jsonResponse({ id: 'rp_job_2' });
      throw new Error(`unexpected fetch ${String(url)}`);
    });

    const req: ImageRequest = {
      model: 'flux-schnell', prompt: 'p', kind: 'image', baseUrl: RUNPOD_BASE,
      onSubmitted: async () => { throw new Error('db write failed'); },
    };

    await expect(runpodServerlessAdapter.generateImage!(req, null, undefined)).rejects.toThrow(/db write failed/);
  });
});

describe('selfhost adapter — onSubmitted is awaited before polling', () => {
  const WORKER_BASE = 'http://worker.local';

  it('does not poll /jobs until the onSubmitted promise resolves', async () => {
    vi.useFakeTimers();
    const { selfHostedAdapter } = await import('../src/lib/gateway/selfhost');
    const order: string[] = [];
    let resolveSubmitted!: () => void;
    const submitted = new Promise<void>((r) => { resolveSubmitted = r; });

    fetchMock.mockImplementation(async (url: string | URL) => {
      const u = String(url);
      if (u.endsWith('/generate')) { order.push('generate'); return jsonResponse({ job_id: 'sh_job_1' }); }
      if (u.includes('/jobs/')) { order.push('jobs'); return jsonResponse({ status: 'completed', outputs: ['https://s3.example/out.png'] }); }
      throw new Error(`unexpected fetch ${u}`);
    });

    const req: ImageRequest = {
      model: 'sd15', prompt: 'p', kind: 'image', baseUrl: WORKER_BASE,
      onSubmitted: async () => {
        order.push('onSubmitted:wait');
        await submitted;
        order.push('onSubmitted:done');
      },
    };

    const promise = selfHostedAdapter.generateImage!(req, null, undefined);
    await flush();
    await flush();
    expect(order).toEqual(['generate', 'onSubmitted:wait']);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(order).toEqual(['generate', 'onSubmitted:wait']);

    resolveSubmitted();
    await vi.advanceTimersByTimeAsync(10_000);
    const result = await promise;

    expect(order).toEqual(['generate', 'onSubmitted:wait', 'onSubmitted:done', 'jobs']);
    expect(result.url).toBe('https://s3.example/out.png');
  });

  it('propagates an onSubmitted persistence failure instead of swallowing it', async () => {
    const { selfHostedAdapter } = await import('../src/lib/gateway/selfhost');
    fetchMock.mockImplementation(async (url: string | URL) => {
      if (String(url).endsWith('/generate')) return jsonResponse({ job_id: 'sh_job_2' });
      throw new Error(`unexpected fetch ${String(url)}`);
    });

    const req: ImageRequest = {
      model: 'sd15', prompt: 'p', kind: 'image', baseUrl: WORKER_BASE,
      onSubmitted: async () => { throw new Error('submission persist failed'); },
    };

    await expect(selfHostedAdapter.generateImage!(req, null, undefined)).rejects.toThrow(/submission persist failed/);
  });
});
