/**
 * Own-GPU cost model for the render gateway.
 *
 * The production render path runs on RunPod Serverless (provider kind
 * `runpod-serverless`): a 24 GB GPU billed per second while a worker is warm.
 * These rates let the admin cost dashboard turn UsageRecord.latencyMs into an
 * estimated GPU cost, and let tests pin the margin story.
 *
 * Rates are defaults here; the owner can override them per provider from
 * Admin → GPU cost (stored in PlatformSetting key `provider_cost_rates`,
 * no migration needed).
 */

import { prisma } from '@/lib/db';

export type GpuCostRate = {
  /** USD per GPU-hour for this provider class. */
  usdPerHour: number;
  /** Human label shown in the dashboard. */
  gpuLabel: string;
};

/** Defaults — keep in sync with the live RunPod endpoint pricing. */
export const GPU_COST_RATES_DEFAULT: Record<string, GpuCostRate> = {
  'runpod-serverless': { usdPerHour: 1.34, gpuLabel: '24 GB GPU · RTX 4090 class (RunPod Serverless)' },
  selfhost: { usdPerHour: 0.69, gpuLabel: 'RTX 3090 (RunPod pod — terminated, historical)' },
};

export const PROVIDER_COST_RATES_KEY = 'provider_cost_rates';

/** Any provider without a rate falls back to this conservative class. */
export const GPU_COST_FALLBACK: GpuCostRate = { usdPerHour: 1.34, gpuLabel: 'unknown GPU class' };

function sanitizeRate(raw: unknown): GpuCostRate | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const usdPerHour = Number(r.usdPerHour);
  if (!Number.isFinite(usdPerHour) || usdPerHour < 0.05 || usdPerHour > 50) return null;
  const gpuLabel = typeof r.gpuLabel === 'string' && r.gpuLabel.trim().length > 0
    ? r.gpuLabel.trim().slice(0, 80)
    : GPU_COST_FALLBACK.gpuLabel;
  return { usdPerHour: Math.round(usdPerHour * 100) / 100, gpuLabel };
}

/** PlatformSetting overrides merged on top of the built-in defaults. */
export async function getProviderCostRates(): Promise<Record<string, GpuCostRate>> {
  const merged: Record<string, GpuCostRate> = { ...GPU_COST_RATES_DEFAULT };
  try {
    const row = await prisma.platformSetting.findUnique({ where: { key: PROVIDER_COST_RATES_KEY } });
    if (row && typeof row.value === 'object' && row.value !== null) {
      for (const [name, raw] of Object.entries(row.value as Record<string, unknown>)) {
        const rate = sanitizeRate(raw);
        if (rate) merged[name] = rate;
      }
    }
  } catch {
    // DB unavailable (tests / boot) — defaults are enough.
  }
  return merged;
}

/** Persist owner overrides. Invalid entries are dropped; empty map clears overrides. */
export async function setProviderCostRates(rates: Record<string, unknown>): Promise<Record<string, GpuCostRate>> {
  const clean: Record<string, GpuCostRate> = {};
  for (const [name, raw] of Object.entries(rates)) {
    const rate = sanitizeRate(raw);
    if (rate) clean[name.slice(0, 60)] = rate;
  }
  await prisma.platformSetting.upsert({
    where: { key: PROVIDER_COST_RATES_KEY },
    create: { key: PROVIDER_COST_RATES_KEY, value: clean },
    update: { value: clean },
  });
  return { ...GPU_COST_RATES_DEFAULT, ...clean };
}
