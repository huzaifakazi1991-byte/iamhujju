import { prisma } from '@/lib/db';
import { sha256 } from '@/lib/crypto';
import { fail } from '@/lib/api';
import { mapRenderJobStatus } from '@/lib/gateway/render-states';

/** Poll a durable media job by id, scoped to the API key's owner. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = req.headers.get('authorization') ?? '';
  const raw = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!raw) return fail(401, 'Missing Authorization header with an API key.');
  const apiKey = await prisma.apiKey.findUnique({ where: { keyHash: sha256(raw) }, include: { User: true } });
  if (!apiKey || apiKey.revoked) return fail(401, 'Invalid or revoked API key.');
  if (apiKey.User.suspended) return fail(403, 'Account suspended.');

  const { id } = await ctx.params;
  const job = await prisma.renderJob.findFirst({
    where: { id, userId: apiKey.User.id },
    select: {
      id: true, status: true, modelSlug: true, capability: true,
      resultUrl: true, errorReason: true, providerJobId: true,
      createdAt: true, updatedAt: true,
    },
  });
  if (!job) return fail(404, 'Media job not found.');

  const mapped = mapRenderJobStatus(
    job.status as Parameters<typeof mapRenderJobStatus>[0],
    job.resultUrl,
    job.errorReason,
  );

  return Response.json({
    id: job.id,
    object: 'media_job',
    status: mapped.status,
    model: job.modelSlug,
    kind: job.capability === 'video' ? 'video' : 'image',
    result_url: mapped.resultUrl,
    error: mapped.error,
    provider_job_id: job.providerJobId,
    created_at: job.createdAt.toISOString(),
    updated_at: job.updatedAt.toISOString(),
  });
}
