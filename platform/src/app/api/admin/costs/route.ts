import { prisma } from '@/lib/db';
import { handleError, ok, requireAdmin } from '@/lib/api';
import { billingUsdPerInr } from '@/lib/fx';
import { FLAT_COST } from '@/lib/gateway/render-pricing';
import type { ImageKind } from '@/lib/gateway/types';
import { TOPUP_PACKS } from '@/lib/topup';
import { getProviderCostRates, getStorageEgressCosts, setProviderCostRates, STORAGE_COST } from '@/lib/gpu-cost';

type Row = {
  provider: string;
  kind: string | null;
  slug: string;
  capability: string;
  flatCostTokens: number | null;
  renders: bigint;
  completed: bigint;
  failed: bigint;
  latencyMs: bigint | null;
  tokens: bigint;
};

/** Cheapest top-up pack per-token price (₹, not paise) — the worst-case token value. */
function cheapestTokenInr(): number {
  const rates = TOPUP_PACKS.map((p) => p.inrPaise / p.tokens / 100);
  return Math.min(...rates);
}

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const days = Math.min(30, Math.max(1, Number(new URL(req.url).searchParams.get('days') ?? 7)));
    const since = new Date(Date.now() - days * 24 * 3600 * 1000);

    const rows = await prisma.$queryRaw<Row[]>`
      SELECT p.name AS provider, p.kind AS kind, m.slug, m.capability,
             m."flatCostTokens" AS "flatCostTokens",
             COUNT(*) AS renders,
             SUM(CASE WHEN u.status = 'completed' THEN 1 ELSE 0 END) AS completed,
             SUM(CASE WHEN u.status IN ('error', 'aborted') THEN 1 ELSE 0 END) AS failed,
             SUM(u."latencyMs") AS "latencyMs",
             SUM(u."totalTokens") AS tokens
      FROM "UsageRecord" u
      JOIN "Model" m ON m.id = u."modelId"
      JOIN "Provider" p ON p.id = m."providerId"
      WHERE u."createdAt" >= ${since} AND m.capability IN ('image', 'video')
      GROUP BY p.name, p.kind, m.slug, m.capability, m."flatCostTokens"
      ORDER BY p.name, m.slug`;

    const rates = await getProviderCostRates();
    const usdPerInr = await billingUsdPerInr();
    const tokenInr = cheapestTokenInr(); // worst-case revenue per token

    const byProvider = new Map<string, {
      provider: string; kind: string | null; gpuLabel: string; usdPerHour: number;
      renders: number; completed: number; failed: number; gpuSeconds: number;
      tokensBilled: number; costInr: number; revenueInr: number; models: { slug: string; capability: string; renders: number; completed: number; flatTokens: number }[];
    }>();

    for (const r of rows) {
      const name = r.provider;
      const rate = rates[name] ?? rates[r.kind ?? ''] ?? { usdPerHour: 1.34, gpuLabel: 'unknown GPU class' };
      let agg = byProvider.get(name);
      if (!agg) {
        agg = { provider: name, kind: r.kind, gpuLabel: rate.gpuLabel, usdPerHour: rate.usdPerHour, renders: 0, completed: 0, failed: 0, gpuSeconds: 0, tokensBilled: 0, costInr: 0, revenueInr: 0, models: [] };
        byProvider.set(name, agg);
      }
      const renders = Number(r.renders);
      const completed = Number(r.completed);
      const failed = Number(r.failed);
      const gpuSeconds = Number(r.latencyMs ?? 0) / 1000;
      const flatTokens = r.flatCostTokens && r.flatCostTokens > 0 ? r.flatCostTokens : FLAT_COST[r.capability as ImageKind] ?? 0;

      agg.renders += renders;
      agg.completed += completed;
      agg.failed += failed;
      agg.gpuSeconds += gpuSeconds;
      agg.tokensBilled += completed * flatTokens;
      agg.models.push({ slug: r.slug, capability: r.capability, renders, completed, flatTokens });
    }

    const providers = [...byProvider.values()].map((a) => {
      const gpuHours = a.gpuSeconds / 3600;
      const costInr = Math.round(gpuHours * a.usdPerHour * usdPerInr * 100) / 100;
      const revenueInr = Math.round(a.tokensBilled * tokenInr * 100) / 100;
      const marginPct = revenueInr > 0 ? Math.round(((revenueInr - costInr) / revenueInr) * 1000) / 10 : null;
      return { ...a, gpuMinutes: Math.round(a.gpuSeconds / 6) / 10, costInr, revenueInr, marginPct };
    });

    const totals = providers.reduce(
      (acc, p) => ({ renders: acc.renders + p.renders, completed: acc.completed + p.completed, costInr: acc.costInr + p.costInr, revenueInr: acc.revenueInr + p.revenueInr }),
      { renders: 0, completed: 0, costInr: 0, revenueInr: 0 },
    );

    const storage = await getStorageEgressCosts(days, usdPerInr);

    return ok({
      days,
      usdPerInr,
      tokenValueInr: tokenInr,
      tokenValueBasis: `cheapest top-up pack (${(tokenInr * 1000).toFixed(2)} ₹/1,000 tokens)`,
      storage: { ...storage, providerLabel: STORAGE_COST.providerLabel, freeStorageGb: STORAGE_COST.freeStorageGb, freeEgressGb: STORAGE_COST.freeEgressGb, usdPerGbMonth: STORAGE_COST.usdPerGbMonth, usdPerGbEgress: STORAGE_COST.usdPerGbEgress },
      providers,
      totals: {
        ...totals,
        costInr: Math.round(totals.costInr * 100) / 100,
        revenueInr: Math.round(totals.revenueInr * 100) / 100,
        marginPct: totals.revenueInr > 0 ? Math.round(((totals.revenueInr - totals.costInr) / totals.revenueInr) * 1000) / 10 : null,
      },
    });
  } catch (err) { return handleError(err); }
}

const rateSchema = (raw: unknown): { usdPerHour: number; gpuLabel: string } | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const usdPerHour = Number(r.usdPerHour);
  if (!Number.isFinite(usdPerHour) || usdPerHour < 0.05 || usdPerHour > 50) return null;
  return { usdPerHour, gpuLabel: typeof r.gpuLabel === 'string' ? r.gpuLabel : '' };
};

export async function PUT(req: Request) {
  try {
    await requireAdmin();
    const body = (await req.json().catch(() => null)) as { rates?: Record<string, unknown> } | null;
    if (!body || typeof body.rates !== 'object' || body.rates === null) {
      return Response.json({ error: 'Body must be { rates: { [providerName]: { usdPerHour, gpuLabel? } } }' }, { status: 400 });
    }
    const clean: Record<string, { usdPerHour: number; gpuLabel: string }> = {};
    for (const [name, raw] of Object.entries(body.rates)) {
      const rate = rateSchema(raw);
      if (rate) clean[name.slice(0, 60)] = rate;
    }
    const saved = await setProviderCostRates(clean);
    return ok({ rates: saved });
  } catch (err) { return handleError(err); }
}
