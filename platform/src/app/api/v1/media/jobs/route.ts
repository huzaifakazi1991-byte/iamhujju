import { prisma } from '@/lib/db';
import { sha256 } from '@/lib/crypto';
import { fail } from '@/lib/api';
import { checkRateLimit } from '@/lib/rate-limit';
import { mediaJobCreateSchema } from '@/lib/validation';
import { executeImageRun } from '@/lib/gateway/run-image';
import { GatewayError } from '@/lib/gateway/types';

export const maxDuration = 300;

/**
 * Async media job submission over the public API key contract.
 * The render pipeline is durable: once the reservation + RenderJob row are
 * committed (before this stream even starts), the job always reaches a
 * terminal state whether or not the caller keeps the connection open — the
 * stream's cancel() handler is a deliberate no-op. So we consume the SSE
 * stream only until the `meta` event (which carries the durable render job
 * id), then return 202 and release the connection; the render continues to
 * durable completion in the background and the client polls the status URL.
 */
export async function POST(req: Request) {
  try {
    const auth = req.headers.get('authorization') ?? '';
    const raw = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!raw) return fail(401, 'Missing Authorization header with an API key.');
    const apiKey = await prisma.apiKey.findUnique({ where: { keyHash: sha256(raw) }, include: { User: true } });
    if (!apiKey || apiKey.revoked) return fail(401, 'Invalid or revoked API key.');
    if (apiKey.User.suspended) return fail(403, 'Account suspended.');

    const minute = await checkRateLimit(`apikey:${apiKey.id}`, 120, 10_000_000);
    if (!minute.allowed) return fail(429, 'Rate limit exceeded.');

    let body: unknown;
    try { body = await req.json(); } catch { return fail(400, 'Invalid JSON body.'); }
    const parsed = mediaJobCreateSchema.safeParse(body);
    if (!parsed.success) {
      return fail(422, parsed.error.issues[0]?.message ?? 'Invalid request body.');
    }

    const stream = await executeImageRun({
      userId: apiKey.User.id,
      isAdmin: false,
      modelSlug: parsed.data.model,
      prompt: parsed.data.prompt,
      kind: 'image',
      clientRequestId: parsed.data.clientRequestId ?? null,
      signal: req.signal,
    });

    const jobId = await readMetaJobId(stream);
    if (!jobId) return fail(502, 'The render pipeline did not return a job id. Please retry.');

    return Response.json(
      { id: jobId, status: 'submitted', model: parsed.data.model, poll_url: `/api/v1/media/jobs/${jobId}` },
      { status: 202 },
    );
  } catch (err) {
    if (err instanceof GatewayError) return fail(err.status, err.message);
    return fail(500, 'Gateway error.');
  }
}

/** Consume the SSE stream until the first `meta` event, then cancel the reader. */
async function readMetaJobId(stream: ReadableStream<Uint8Array>): Promise<string | null> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        const line = frame.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;
        try {
          const ev = JSON.parse(line.slice(6)) as { type?: string; usageRecordId?: string; error?: string; status?: string };
          if (ev.type === 'meta' && ev.usageRecordId) return ev.usageRecordId;
          if (ev.type === 'error') return null;
          if (ev.type === 'done') return null;
        } catch { /* skip malformed frame */ }
      }
    }
  } finally {
    // Safe: cancel() is a no-op — the pipeline always drives the job to a
    // durable state (settled / released / needs_review) regardless.
    reader.cancel().catch(() => undefined);
  }
  return null;
}
