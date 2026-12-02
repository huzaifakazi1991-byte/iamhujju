import { prisma } from '@/lib/db';
import { handleError, requireAdmin } from '@/lib/api';
import { getProviderCostRates } from '@/lib/gpu-cost';
import { billingUsdPerInr } from '@/lib/fx';

/**
 * CSV export of per-render usage for reconciling the platform's estimated GPU
 * cost against the actual RunPod invoice (billing page → export, compare
 * GPU-minutes and ₹). scope: image/video renders only; chat rows excluded.
 */
type UsageRow = {
  createdAt: Date; provider: string; slug: string; capability: string;
  status: string; latencyMs: number | null; totalTokens: bigint;
  outputBytes: number | null; flatCostTokens: number | null;
};

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const days = Math.min(90, Math.max(1, Number(new URL(req.url).searchParams.get('days') ?? 30)));
    const since = new Date(Date.now() - days * 24 * 3600 * 1000);

    const rows = (await prisma.$queryRaw<UsageRow[]>`
      SELECT u."createdAt", p.name AS provider, m.slug, m.capability, u.status,
             u."latencyMs", u."totalTokens", u."outputBytes", m."flatCostTokens"
      FROM "UsageRecord" u
      JOIN "Model" m ON m.id = u."modelId"
      JOIN "Provider" p ON p.id = m."providerId"
      WHERE u."createdAt" >= ${since} AND m.capability IN ('image', 'video')
      ORDER BY u."createdAt" ASC`) as unknown as UsageRow[];

    const rates = await getProviderCostRates();
    const usdPerInr = await billingUsdPerInr();
    const inr = (n: number) => n.toFixed(4);

    const lines = [
      'createdAt,provider,model,capability,status,latencySeconds,gpuSeconds,estGpuCostInr,tokensBilled,outputBytes',
    ];
    for (const r of rows) {
      const rate = rates[r.provider] ?? { usdPerHour: 1.34 };
      const gpuSeconds = (r.latencyMs ?? 0) / 1000;
      const costInr = (gpuSeconds / 3600) * rate.usdPerHour * usdPerInr;
      const billed = r.status === 'completed' ? (r.flatCostTokens && r.flatCostTokens > 0 ? r.flatCostTokens : 0) : 0;
      lines.push([
        new Date(r.createdAt).toISOString(),
        r.provider, r.slug, r.capability, r.status,
        ((r.latencyMs ?? 0) / 1000).toFixed(1),
        gpuSeconds.toFixed(1),
        inr(costInr),
        String(billed),
        r.outputBytes === null ? '' : String(r.outputBytes),
      ].join(','));
    }

    return new Response(lines.join('\n'), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="iamhujju-usage-${days}d.csv"`,
      },
    });
  } catch (err) { return handleError(err); }
}
