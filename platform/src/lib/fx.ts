import { prisma } from '@/lib/db';

/**
 * Live USD→INR exchange rate for the platform.
 *
 * Two rates matter and they are intentionally different:
 *  - DISPLAY rate (getFxRate): the verifiable mid-market rate shown to customers
 *    (pricing page, /api/fx). Sourced from a free daily-refresh API.
 *  - BILLING rate (billingUsdPerInr): mid-market + bank conversion spread — the
 *    rupees it actually costs to turn INR revenue into USD GPU spend.
 *
 * Freshness: cached in memory + PlatformSetting (`fx_usd_inr`), refreshed when the
 * API's next-update window has passed. Every failure falls back to the last good
 * stored rate, then to FX_FALLBACK_RATE — billing never breaks or blocks on FX.
 */

export const FX_FALLBACK_RATE = 93.15; // verified live mid-market, 30 Nov 2026 (open.er-api.com)
export const FX_COST_SPREAD_PCT = 3; // bank spread on real INR→USD conversion
const SETTING_KEY = 'fx_usd_inr';
const API_URL = 'https://open.er-api.com/v6/latest/USD';

export type FxRate = {
  /** mid-market INR per 1 USD */
  rate: number;
  source: string;
  fetchedAt: string;
  nextUpdateAt: string | null;
};

let memory: FxRate | null = null;

function validRate(r: unknown): r is number {
  return typeof r === 'number' && Number.isFinite(r) && r >= 50 && r <= 200;
}

async function fetchLive(): Promise<FxRate | null> {
  try {
    const res = await fetch(API_URL, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      rates?: { INR?: unknown };
      time_last_update_utc?: string;
      time_next_update_utc?: string;
    };
    const rate = json.rates?.INR;
    if (!validRate(rate)) return null;
    return {
      rate,
      source: 'open.er-api.com (mid-market, daily refresh)',
      fetchedAt: new Date().toISOString(),
      nextUpdateAt: json.time_next_update_utc ? new Date(json.time_next_update_utc).toISOString() : null,
    };
  } catch {
    return null;
  }
}

async function readStored(): Promise<FxRate | null> {
  try {
    const row = await prisma.platformSetting.findUnique({ where: { key: SETTING_KEY } });
    if (!row) return null;
    const value = row.value as FxRate;
    return validRate(value?.rate) ? value : null;
  } catch {
    return null;
  }
}

async function store(fx: FxRate): Promise<void> {
  try {
    await prisma.platformSetting.upsert({
      where: { key: SETTING_KEY },
      create: { key: SETTING_KEY, value: fx },
      update: { value: fx },
    });
  } catch {
    /* cache write is best-effort */
  }
}

function stillFresh(fx: FxRate): boolean {
  return !fx.nextUpdateAt || new Date(fx.nextUpdateAt).getTime() > Date.now();
}

/** Display rate: mid-market INR per USD, cached + self-refreshing. */
export async function getFxRate(force = false): Promise<FxRate> {
  if (!force && memory && stillFresh(memory)) return memory;
  if (!force) {
    const stored = await readStored();
    if (stored && stillFresh(stored)) {
      memory = stored;
      return stored;
    }
  }
  const live = await fetchLive();
  if (live) {
    memory = live;
    void store(live);
    return live;
  }
  const lastGood = memory ?? (await readStored());
  if (lastGood) return lastGood;
  return { rate: FX_FALLBACK_RATE, source: 'built-in fallback', fetchedAt: new Date().toISOString(), nextUpdateAt: null };
}

/** Billing rate: what converts USD prices into INR at checkout (mid + spread, or manual override). */
export async function billingUsdPerInr(): Promise<number> {
  const manual = Number(process.env.RAZORPAY_USD_TO_INR ?? '');
  if (Number.isFinite(manual) && manual > 0) return manual;
  const fx = await getFxRate();
  return Math.round(fx.rate * (1 + FX_COST_SPREAD_PCT / 100) * 100) / 100;
}

/** Test helper: clear the in-memory cache. */
export function resetFxMemoryForTests(): void {
  memory = null;
}
