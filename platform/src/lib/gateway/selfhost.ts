import {
  GatewayError,
  type ChatEvent,
  type ChatParams,
  type ImageRequest,
  type ImageResult,
  type ProviderAdapter,
} from '@/lib/gateway/types';

const POLL_INTERVAL_MS = 2_000;
const ABORTED = 'Render cancelled.';

function workerHeaders(credential: string | null): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (credential) {
    headers['x-api-key'] = credential;
    headers.Authorization = `Bearer ${credential}`;
  }
  return headers;
}

function workerBase(baseUrl: string | null | undefined): string {
  const base = (baseUrl ?? '').trim().replace(/\/$/, '');
  if (!base) throw new GatewayError(400, 'The self-hosted worker needs a base URL. Set it in Admin → Providers.');
  return base;
}

function wrapNetworkError(base: string, err: unknown): GatewayError {
  if (err instanceof GatewayError) return err;
  const cause = (err as Error & { cause?: unknown })?.cause ?? err;
  return new GatewayError(502, `Could not reach the self-hosted worker at ${base} (${String(cause)})`);
}

async function workerFetch(url: string, init: RequestInit, base: string, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal });
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
    throw wrapNetworkError(base, err);
  }
  if (res.status === 401 || res.status === 403) {
    throw new GatewayError(401, '401 Unauthorized: the self-hosted worker rejected the shared key.');
  }
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try { detail = `${res.status} ${(await res.text()).slice(0, 300)}`; } catch { /* keep status line */ }
    throw new GatewayError(502, `The self-hosted worker answered: ${detail}`);
  }
  return res;
}

async function pollSleep(signal?: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, POLL_INTERVAL_MS);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new GatewayError(499, ABORTED));
      },
      { once: true },
    );
  });
}

type HealthBody = { gpu?: string; engine?: string; jobs_active?: number };
type SubmitBody = { job_id?: string };
type JobBody = { status?: string; outputs?: string[]; error?: string };

// ── Phase 0.4 recovery: standalone job-status helper for the recovery sweep ──

export type SelfhostStatusResult =
  | { state: 'COMPLETED'; url: string | null; error?: string }
  | { state: 'FAILED' | 'CANCELLED' | 'TIMED_OUT'; url: null; error?: string }
  | { state: 'IN_QUEUE' | 'IN_PROGRESS'; url: null }
  | { state: 'UNKNOWN'; url: null; error: string };

const SELFHOST_STATE_MAP: Record<string, SelfhostStatusResult['state']> = {
  queued: 'IN_QUEUE',
  processing: 'IN_PROGRESS',
  running: 'IN_PROGRESS',
  completed: 'COMPLETED',
  failed: 'FAILED',
  cancelled: 'CANCELLED',
  canceled: 'CANCELLED',
  timed_out: 'TIMED_OUT',
};

/**
 * Single GET /jobs/{id} probe using the SAME established self-hosted worker
 * contract as generateImage (worker/app.py: {status, outputs, error}, lowercase
 * statuses). Never throws for provider-side conditions — unknown statuses and
 * network failures come back as UNKNOWN so the sweeper preserves the job.
 */
export async function getSelfhostJobStatus(
  baseUrl: string | null | undefined,
  credential: string | null,
  jobId: string,
): Promise<SelfhostStatusResult> {
  let base: string;
  try {
    base = workerBase(baseUrl);
  } catch (err) {
    return { state: 'UNKNOWN', url: null, error: (err as Error).message };
  }
  try {
    const res = await fetch(`${base}/jobs/${encodeURIComponent(jobId)}`, { headers: workerHeaders(credential) });
    if (res.status === 404) {
      return { state: 'UNKNOWN', url: null, error: `selfhost job ${jobId} not found (worker may have restarted)` };
    }
    if (!res.ok) {
      return { state: 'UNKNOWN', url: null, error: `selfhost worker answered ${res.status} ${res.statusText}` };
    }
    const job = (await res.json()) as JobBody;
    const state = SELFHOST_STATE_MAP[(job.status ?? '').toLowerCase()];
    if (!state) {
      return { state: 'UNKNOWN', url: null, error: `unrecognised selfhost status ${String(job.status)}` };
    }
    if (state === 'UNKNOWN') {
      return { state, url: null, error: `selfhost reported status ${String(job.status)}` };
    }
    if (state === 'COMPLETED') {
      return { state, url: job.outputs?.[0] ?? null, error: job.error };
    }
    if (state === 'FAILED' || state === 'CANCELLED' || state === 'TIMED_OUT') {
      return { state, url: null, error: job.error };
    }
    return { state, url: null };
  } catch (err) {
    return { state: 'UNKNOWN', url: null, error: (err as Error).message };
  }
}

export const selfHostedAdapter: ProviderAdapter = {
  async *streamChat(params: ChatParams, credential: string | null, signal?: AbortSignal): AsyncGenerator<ChatEvent> {
    const base = workerBase(params.baseUrl);
    const res = await workerFetch(`${base}/health`, { headers: workerHeaders(credential) }, base, signal);
    const health = (await res.json()) as HealthBody;
    const detail = [health.engine, health.gpu].filter(Boolean).join(' · ') || 'worker online';
    const active = typeof health.jobs_active === 'number' ? `, ${health.jobs_active} job(s) in flight` : '';
    yield { type: 'delta', text: `pong ${params.model} — self-hosted ${detail}${active}.` };
    yield { type: 'usage', promptTokens: 1, completionTokens: 1 };
  },

  async generateImage(req: ImageRequest, credential: string | null, signal?: AbortSignal): Promise<ImageResult> {
    const base = workerBase(req.baseUrl);
    const submit = await workerFetch(
      `${base}/generate`,
      {
        method: 'POST',
        headers: workerHeaders(credential),
        body: JSON.stringify({ model: req.model, prompt: req.prompt, kind: req.kind }),
      },
      base,
      signal,
    );
    const queued = (await submit.json()) as SubmitBody;
    if (!queued.job_id) throw new GatewayError(502, 'The self-hosted worker did not return a job id.');
    // Phase 0.4: same durability contract as the RunPod adapter — the job id
    // is durably persisted (awaited) before polling starts.
    await req.onSubmitted?.(queued.job_id);

    for (;;) {
      if (signal?.aborted) throw new GatewayError(499, ABORTED);
      await pollSleep(signal);
      const poll = await workerFetch(`${base}/jobs/${encodeURIComponent(queued.job_id)}`, { headers: workerHeaders(credential) }, base, signal);
      const job = (await poll.json()) as JobBody;
      if (job.status === 'completed') {
        const url = job.outputs?.[0];
        if (!url) throw new GatewayError(502, 'The render finished but the worker returned no output URL.');
        return { url, kind: req.kind, note: 'Rendered on your self-hosted GPU worker.' };
      }
      if (job.status === 'failed' || job.status === 'cancelled') {
        throw new GatewayError(502, job.error || 'The render failed on the self-hosted worker.');
      }
    }
  },
};
