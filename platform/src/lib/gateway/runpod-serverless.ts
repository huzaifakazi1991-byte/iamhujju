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

function endpointBase(baseUrl: string | null | undefined): string {
  const base = (baseUrl ?? '').trim().replace(/\/+$/, '');
  if (!/https:\/\/api\.runpod\.ai\/v2\/[a-z0-9]+$/i.test(base)) {
    throw new GatewayError(
      400,
      'The RunPod Serverless provider needs a base URL like https://api.runpod.ai/v2/<endpoint-id>. Set it in Admin → Providers.',
    );
  }
  return base;
}

function authHeaders(credential: string | null): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (credential) headers.Authorization = `Bearer ${credential}`;
  return headers;
}

async function runpodFetch(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal });
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
    throw new GatewayError(502, `Could not reach the RunPod serverless API (${String(err)})`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new GatewayError(401, '401 Unauthorized: RunPod rejected the API key. Paste a valid key in Admin → Providers.');
  }
  if (res.status === 404) {
    throw new GatewayError(404, '404 Not Found: that RunPod endpoint id does not exist (check the base URL).');
  }
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try { detail = `${res.status} ${(await res.text()).slice(0, 300)}`; } catch { /* keep status line */ }
    throw new GatewayError(502, `RunPod serverless answered: ${detail}`);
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

type RunpodHealth = { jobs?: { completed?: number; failed?: number; in_queue?: number; in_progress?: number }; workers?: number };

type RunpodJob = {
  id?: string;
  status?: string;
  output?: unknown;
  error?: string;
};

export function outputUrlFromRunpod(output: unknown): string | null {
  if (typeof output === 'string') return output || null;
  if (Array.isArray(output)) return output.length ? outputUrlFromRunpod(output[0]) : null;
  if (output && typeof output === 'object') {
    const record = output as Record<string, unknown>;
    for (const key of ['output_url', 'url', 'video_url', 'image_url']) {
      const value = record[key];
      if (typeof value === 'string' && value) return value;
    }
  }
  return null;
}

// ── Phase 0.4: standalone job-status / cancel helpers for the recovery sweep ──

export type RunpodStatusResult =
  | { state: 'COMPLETED'; url: string | null; error?: string }
  | { state: 'FAILED' | 'CANCELLED' | 'TIMED_OUT'; url: null; error?: string }
  | { state: 'IN_QUEUE' | 'IN_PROGRESS'; url: null }
  | { state: 'UNKNOWN'; url: null; error: string };

/** Single /status/{id} probe for the recovery sweeper. Never throws for provider-side conditions. */
export async function getJobStatus(baseUrl: string | null | undefined, credential: string | null, jobId: string): Promise<RunpodStatusResult> {
  let base: string;
  try {
    base = endpointBase(baseUrl);
  } catch (err) {
    return { state: 'UNKNOWN', url: null, error: (err as Error).message };
  }
  try {
    const res = await runpodFetch(`${base}/status/${encodeURIComponent(jobId)}`, { headers: authHeaders(credential) });
    const job = (await res.json()) as RunpodJob;
    const status = (job.status ?? '').toUpperCase();
    if (status === 'COMPLETED') return { state: 'COMPLETED', url: outputUrlFromRunpod(job.output), error: job.error };
    if (status === 'FAILED' || status === 'CANCELLED' || status === 'TIMED_OUT') return { state: status, url: null, error: job.error };
    if (status === 'IN_QUEUE' || status === 'IN_PROGRESS') return { state: status, url: null };
    return { state: 'UNKNOWN', url: null, error: `unrecognised status ${String(job.status)}` };
  } catch (err) {
    return { state: 'UNKNOWN', url: null, error: (err as Error).message };
  }
}

/**
 * Best-effort POST /cancel/{id}. Documented to return immediately with the
 * canceled status; edge-state response bodies are undocumented, so EVERY
 * outcome is tolerated (404 / already-completed / network error) and never
 * throws. A 200 proves cancellation was ACCEPTED, not that billing stopped.
 */
export async function cancelJob(baseUrl: string | null | undefined, credential: string | null, jobId: string): Promise<{ requested: boolean; detail?: string }> {
  let base: string;
  try {
    base = endpointBase(baseUrl);
  } catch (err) {
    return { requested: false, detail: (err as Error).message };
  }
  try {
    const res = await fetch(`${base}/cancel/${encodeURIComponent(jobId)}`, { method: 'POST', headers: authHeaders(credential) });
    return { requested: res.ok, detail: `${res.status} ${res.statusText}` };
  } catch (err) {
    return { requested: false, detail: (err as Error).message };
  }
}

export const runpodServerlessAdapter: ProviderAdapter = {
  async *streamChat(params: ChatParams, credential: string | null, signal?: AbortSignal): AsyncGenerator<ChatEvent> {
    const base = endpointBase(params.baseUrl);
    const res = await runpodFetch(`${base}/health`, { headers: authHeaders(credential) }, signal);
    const health = (await res.json()) as RunpodHealth;
    const jobs = health.jobs ?? {};
    const detail = [
      jobs.in_queue ? `${jobs.in_queue} queued` : null,
      jobs.in_progress ? `${jobs.in_progress} running` : null,
      'endpoint online',
    ]
      .filter(Boolean)
      .join(' · ');
    yield { type: 'delta', text: `pong ${params.model} — RunPod serverless: ${detail}.` };
    yield { type: 'usage', promptTokens: 1, completionTokens: 1 };
  },

  async generateImage(req: ImageRequest, credential: string | null, signal?: AbortSignal): Promise<ImageResult> {
    const base = endpointBase(req.baseUrl);
    const submit = await runpodFetch(
      `${base}/run`,
      {
        method: 'POST',
        headers: authHeaders(credential),
        body: JSON.stringify({ input: { model: req.model, prompt: req.prompt, kind: req.kind } }),
      },
      signal,
    );
    const submitted = (await submit.json()) as RunpodJob;
    const jobId = submitted.id;
    if (!jobId) throw new GatewayError(502, 'RunPod did not return a job id for the render.');
    // Defect D: AWAIT submission persistence — the provider can complete in
    // seconds, and completion processing must never outrun the durable
    // providerJobId write. A persistence failure propagates to the caller.
    await req.onSubmitted?.(jobId);

    for (;;) {
      if (signal?.aborted) throw new GatewayError(499, ABORTED);
      await pollSleep(signal);
      const poll = await runpodFetch(`${base}/status/${encodeURIComponent(jobId)}`, { headers: authHeaders(credential) }, signal);
      const job = (await poll.json()) as RunpodJob;
      const status = (job.status ?? '').toUpperCase();
      if (status === 'COMPLETED') {
        const url = outputUrlFromRunpod(job.output);
        if (!url) throw new GatewayError(502, 'The render finished but RunPod returned no output URL.');
        return { url, kind: req.kind, note: 'Rendered on RunPod serverless.', providerJobId: jobId };
      }
      if (status === 'FAILED' || status === 'CANCELLED' || status === 'TIMED_OUT') {
        throw new GatewayError(502, job.error || `The render ${status.toLowerCase()} on RunPod serverless.`);
      }
    }
  },
};
