import { prisma } from '@/lib/db';

export type ModelStats = {
  requests24h: number;
  tokens24h: number;
  errors24h: number;
  avgLatencyMs: number | null;
};

export type ModelState = 'live' | 'degraded' | 'idle' | 'offline';

export type ModelStatus = {
  state: ModelState;
  label: string;
  detail: string;
};

const TEST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const ERROR_RATE_DEGRADED = 0.1;

export function emptyStats(): ModelStats {
  return { requests24h: 0, tokens24h: 0, errors24h: 0, avgLatencyMs: null };
}

export async function computeUsageStats24h(): Promise<Map<string, ModelStats>> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const usage = await prisma.usageRecord.groupBy({
    by: ['modelId', 'status'],
    where: { createdAt: { gte: since }, modelId: { not: null } },
    _count: { _all: true },
    _sum: { totalTokens: true },
    _avg: { latencyMs: true },
  });

  const statsByModel = new Map<string, ModelStats & { latencySum: number; latencyCount: number }>();
  for (const row of usage) {
    if (row.modelId === null) continue;
    const s = statsByModel.get(row.modelId) ?? { ...emptyStats(), latencySum: 0, latencyCount: 0 };
    s.requests24h += row._count._all;
    s.tokens24h += Number(row._sum.totalTokens ?? 0);
    if (row.status === 'error') s.errors24h += row._count._all;
    if (row._avg.latencyMs != null) {
      s.latencySum += row._avg.latencyMs * row._count._all;
      s.latencyCount += row._count._all;
    }
    statsByModel.set(row.modelId, s);
  }
  const result = new Map<string, ModelStats>();
  for (const [modelId, s] of statsByModel) {
    result.set(modelId, {
      requests24h: s.requests24h,
      tokens24h: s.tokens24h,
      errors24h: s.errors24h,
      avgLatencyMs: s.latencyCount > 0 ? Math.round(s.latencySum / s.latencyCount) : null,
    });
  }
  return result;
}

export type StatusInput = {
  enabled: boolean;
  lastTestAt: Date | null;
  lastTestOk: boolean | null;
};

// Status is derived exclusively from real signals: the admin provider
// connectivity test (fresh within 7 days) and observed request traffic over
// the last 24h. Models with neither show "idle" — never a guess.
export function deriveModelStatus(provider: StatusInput, stats: ModelStats, now: Date = new Date()): ModelStatus {
  if (!provider.enabled) {
    return { state: 'offline', label: 'Offline', detail: 'Provider is disabled.' };
  }
  const testAge = provider.lastTestAt ? now.getTime() - provider.lastTestAt.getTime() : null;
  const testFresh = testAge != null && testAge <= TEST_MAX_AGE_MS;
  if (provider.lastTestOk === true && testFresh) {
    return { state: 'live', label: 'Live', detail: `Verified by provider connectivity test ${relativeAge(testAge)} ago.` };
  }
  if (provider.lastTestOk === false && testFresh) {
    return { state: 'degraded', label: 'Degraded', detail: `Provider connectivity test failed ${relativeAge(testAge)} ago.` };
  }
  if (stats.requests24h > 0) {
    const errorRate = stats.errors24h / stats.requests24h;
    if (errorRate >= ERROR_RATE_DEGRADED) {
      return { state: 'degraded', label: 'Degraded', detail: `${Math.round(errorRate * 100)}% of ${stats.requests24h} requests in the last 24h failed.` };
    }
    return { state: 'live', label: 'Live', detail: `${stats.requests24h} requests served in the last 24h, ${Math.round(errorRate * 100)}% errors.` };
  }
  return { state: 'idle', label: 'Idle', detail: 'No recent traffic and no fresh provider test — status unknown.' };
}

function relativeAge(ageMs: number): string {
  const mins = Math.round(ageMs / 60000);
  if (mins < 1) return 'less than a minute';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'}`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'}`;
  return `${Math.round(hours / 24)} day${Math.round(hours / 24) === 1 ? '' : 's'}`;
}
