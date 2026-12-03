import {
  GatewayError,
  type ChatEvent,
  type ChatParams,
  type ImageRequest,
  type ImageResult,
  type ProviderAdapter,
} from '@/lib/gateway/types';

// fal.ai queue API (verified against docs.fal.ai/model-endpoints/queue):
//   Submit  POST {base}/{model-id}          Authorization: Key $FAL_KEY
//           -> { request_id, status_url, response_url, queue_position }
//   Status  GET status_url                  -> { status: IN_QUEUE|IN_PROGRESS|COMPLETED, response_url, error? }
//   Result  GET response_url                -> { images:[{url}] } | { video:{url} } | { image_url|video_url|url }
//   Cancel  PUT cancel_url                  -> 200 | 202 | 400 ALREADY_COMPLETED | 404 NOT_FOUND
// status_url / response_url are scoped to {base}/{owner}/{app} (the FIRST TWO
// path segments of the model id), never the full model id.
const POLL_INTERVAL_MS = 3_000;
const DEFAULT_BASE = 'https://queue.fal.run';
const ABORTED = 'Render cancelled.';

function endpointBase(baseUrl: string | null | undefined): string {
  const base = (baseUrl ?? '').trim().replace(/\/+$/, '') || DEFAULT_BASE;
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(base)) {
    throw new GatewayError(
      400,
      'The fal.ai provider needs a base URL like https://queue.fal.run (no path). Set it in Admin \u2192 Providers.',
    );
  }
  return base;
}

function authHeaders(credential: string | null): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (credential) headers.Authorization = `Key ${credential}`;
  return headers;
}

async function falFetch(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal });
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
    throw new GatewayError(502, `Could not reach the fal.ai queue API (${String(err)})`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new GatewayError(401, '401 Unauthorized: fal.ai rejected the API key. Paste a valid FAL_KEY in Admin \u2192 Providers.');
  }
  if (res.status === 404) {
    throw new GatewayError(404, '404 Not Found: fal.ai does not recognise that model id (check the model slug, e.g. fal-ai/flux-pro/v1.1).');
  }
  if (res.status === 422) {
    let detail = 'fal.ai rejected the request payload.';
    try { detail = `fal.ai rejected the request: ${(await res.text()).slice(0, 300)}`; } catch { /* keep default */ }
    throw new GatewayError(422, detail);
  }
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try { detail = `${res.status} ${(await res.text()).slice(0, 300)}`; } catch { /* keep status line */ }
    throw new GatewayError(502, `fal.ai answered: ${detail}`);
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

type FalSubmitResponse = {
  request_id?: string;
  status_url?: string;
  response_url?: string;
};

type FalStatusResponse = {
  status?: string;
  response_url?: string;
  queue_position?: number;
  error?: string;
  error_type?: string;
};

/** Extract a media URL from a fal.ai queue result payload. */
export function outputUrlFromFal(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return typeof payload === 'string' && payload ? payload : null;
  const record = payload as Record<string, unknown>;
  const images = record.images;
  if (Array.isArray(images) && images.length > 0) {
    const first = images[0];
    if (first && typeof first === 'object' && typeof (first as Record<string, unknown>).url === 'string') {
      return (first as Record<string, unknown>).url as string;
    }
    if (typeof first === 'string' && first) return first;
  }
  for (const key of ['video', 'image']) {
    const nested = record[key];
    if (nested && typeof nested === 'object' && typeof (nested as Record<string, unknown>).url === 'string') {
      return (nested as Record<string, unknown>).url as string;
    }
  }
  for (const key of ['image_url', 'video_url', 'audio_url', 'url', 'output_url']) {
    const value = record[key];
    if (typeof value === 'string' && value) return value;
  }
  return null;
}

/**
 * Rebuild fal queue URLs from (base, modelId, requestId) for the recovery
 * sweep, which has no submit response to hand it the URLs. fal scopes request
 * URLs to {base}/{owner}/{app} \u2014 the FIRST TWO path segments of the model id
 * (fal-ai/flux-pro from fal-ai/flux-pro/v1.1).
 */
function falRequestUrls(baseUrl: string | null | undefined, modelId: string, requestId: string): { statusUrl: string; responseUrl: string } {
  const base = endpointBase(baseUrl);
  const segments = modelId.split('/').filter(Boolean);
  if (segments.length < 2) {
    throw new GatewayError(400, `fal.ai model id "${modelId}" must look like owner/app (e.g. fal-ai/flux-pro/v1.1).`);
  }
  const scope = `${encodeURIComponent(segments[0])}/${encodeURIComponent(segments[1])}`;
  const requestBase = `${base}/${scope}/requests/${encodeURIComponent(requestId)}`;
  return { statusUrl: `${requestBase}/status`, responseUrl: requestBase };
}

function mapFalStatus(raw: string | undefined, error?: string):
  | { state: 'COMPLETED'; url: null; error?: string }
  | { state: 'FAILED' | 'CANCELLED' | 'TIMED_OUT'; url: null; error?: string }
  | { state: 'IN_QUEUE' | 'IN_PROGRESS'; url: null }
  | { state: 'UNKNOWN'; url: null; error: string } {
  const status = (raw ?? '').toUpperCase();
  if (status === 'COMPLETED' || status === 'OK') return { state: 'COMPLETED', url: null, error };
  if (status === 'FAILED' || status === 'ERROR') return { state: 'FAILED', url: null, error: error ?? 'fal.ai reported the job failed.' };
  if (status === 'CANCELLED' || status === 'CANCELED') return { state: 'CANCELLED', url: null, error };
  if (status === 'IN_QUEUE' || status === 'QUEUED') return { state: 'IN_QUEUE', url: null };
  if (status === 'IN_PROGRESS' || status === 'RUNNING') return { state: 'IN_PROGRESS', url: null };
  return { state: 'UNKNOWN', url: null, error: `unrecognised fal status ${String(raw)}` };
}

/**
 * Fetch the result payload from a COMPLETED fal request and extract the media
 * URL. Returns null when the payload carries no recognisable output.
 */
async function fetchFalResult(responseUrl: string, credential: string | null, signal?: AbortSignal): Promise<string | null> {
  const res = await falFetch(responseUrl, { headers: authHeaders(credential) }, signal);
  const payload = await res.json();
  return outputUrlFromFal(payload);
}

/**
 * Standalone status probe for the recovery sweeper. COMPLETED also fetches the
 * result URL so the sweep can settle + deliver from the durable media URL.
 * Never throws for provider-side conditions \u2014 uncertainty maps to UNKNOWN
 * and the job's reservation and state are preserved.
 */
export async function getFalJobStatus(
  baseUrl: string | null | undefined,
  credential: string | null,
  jobId: string,
  modelId: string,
  signal?: AbortSignal,
): Promise<
  | { state: 'COMPLETED'; url: string | null; error?: string }
  | { state: 'FAILED' | 'CANCELLED' | 'TIMED_OUT'; url: null; error?: string }
  | { state: 'IN_QUEUE' | 'IN_PROGRESS'; url: null }
  | { state: 'UNKNOWN'; url: null; error: string }
> {
  try {
    const { statusUrl, responseUrl } = falRequestUrls(baseUrl, modelId, jobId);
    const res = await falFetch(statusUrl, { headers: authHeaders(credential) }, signal);
    const status = (await res.json()) as FalStatusResponse;
    const mapped = mapFalStatus(status.status, status.error ?? status.error_type);
    if (mapped.state === 'COMPLETED') {
      const url = await fetchFalResult(status.response_url ?? responseUrl, credential, signal).catch(() => null);
      return { state: 'COMPLETED', url, error: mapped.error };
    }
    return mapped;
  } catch (err) {
    return { state: 'UNKNOWN', url: null, error: (err as Error).message };
  }
}

/** Best-effort PUT to the cancel URL. Every outcome is tolerated. */
export async function cancelFalJob(
  baseUrl: string | null | undefined,
  credential: string | null,
  jobId: string,
  modelId: string,
): Promise<{ requested: boolean; detail?: string }> {
  try {
    const { responseUrl } = falRequestUrls(baseUrl, modelId, jobId);
    const res = await fetch(`${responseUrl}/cancel`, { method: 'PUT', headers: authHeaders(credential) });
    return { requested: res.ok, detail: `${res.status} ${res.statusText}` };
  } catch (err) {
    return { requested: false, detail: (err as Error).message };
  }
}

export const falAdapter: ProviderAdapter = {
  async *streamChat(params: ChatParams, _credential: string | null, _signal?: AbortSignal): AsyncGenerator<ChatEvent> {
    // fal.ai is a media-only provider; chat models should not point at it.
    endpointBase(params.baseUrl);
    yield { type: 'delta', text: `${params.model} is hosted on fal.ai, which serves image and video generation only. Use it with an image- or video-capable model.` };
    yield { type: 'usage', promptTokens: 1, completionTokens: 1 };
  },

  async generateImage(req: ImageRequest, credential: string | null, signal?: AbortSignal): Promise<ImageResult> {
    const base = endpointBase(req.baseUrl);
    const submit = await falFetch(
      `${base}/${req.model}`,
      {
        method: 'POST',
        headers: authHeaders(credential),
        body: JSON.stringify({ prompt: req.prompt }),
      },
      signal,
    );
    const submitted = (await submit.json()) as FalSubmitResponse;
    const requestId = submitted.request_id;
    if (!requestId) throw new GatewayError(502, 'fal.ai did not return a request_id for the render.');
    // Defect D contract: AWAIT submission persistence before polling \u2014 the
    // provider can finish in seconds and completion processing must never
    // outrun the durable providerJobId write. Failures propagate.
    await req.onSubmitted?.(requestId);

    // Prefer the URLs from the submit response (authoritative); fall back to
    // URLs reconstructed from the model id when fal omits them.
    let statusUrl = submitted.status_url;
    let responseUrl = submitted.response_url;
    if (!statusUrl || !responseUrl) {
      const reconstructed = falRequestUrls(base, req.model, requestId);
      statusUrl = statusUrl ?? reconstructed.statusUrl;
      responseUrl = responseUrl ?? reconstructed.responseUrl;
    }

    for (;;) {
      if (signal?.aborted) throw new GatewayError(499, ABORTED);
      await pollSleep(signal);
      const poll = await falFetch(statusUrl, { headers: authHeaders(credential) }, signal);
      const job = (await poll.json()) as FalStatusResponse;
      const mapped = mapFalStatus(job.status, job.error ?? job.error_type);
      if (mapped.state === 'COMPLETED') {
        const url = await fetchFalResult(job.response_url ?? responseUrl, credential, signal);
        if (!url) throw new GatewayError(502, 'The render finished but fal.ai returned no output URL.');
        return { url, kind: req.kind, note: 'Rendered on fal.ai.', providerJobId: requestId };
      }
      if (mapped.state === 'FAILED' || mapped.state === 'CANCELLED' || mapped.state === 'TIMED_OUT') {
        throw new GatewayError(502, mapped.error ?? `The render ${mapped.state.toLowerCase()} on fal.ai.`);
      }
    }
  },
};
