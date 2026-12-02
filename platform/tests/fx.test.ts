import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const FX_API = 'https://open.er-api.com/v6/latest/USD';

type Mod = typeof import('@/lib/fx');

// Isolation: the PlatformSetting cache (fx_usd_inr) must NEVER reach a real
// database in tests — a rate persisted by an earlier run (test suite, app, or
// a previous CI run sharing the database) would otherwise be served as "fresh"
// and make these assertions depend on live external state. vi.hoisted keeps
// the same mock instances alive across vi.resetModules() in freshFx().
const platformSetting = vi.hoisted(() => ({
  findUnique: vi.fn(async () => null),
  upsert: vi.fn(async () => null),
}));

vi.mock('@/lib/db', () => ({
  prisma: { platformSetting },
}));

async function freshFx(): Promise<Mod> {
  vi.resetModules();
  return import('@/lib/fx');
}

function stubFetch(payload: unknown, ok = true) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(payload), { status: ok ? 200 : 500 })));
}

const LIVE_PAYLOAD = {
  rates: { INR: 93.154575 },
  time_last_update_utc: 'Mon, 30 Nov 2026 00:02:32 +0000',
  time_next_update_utc: 'Tue, 01 Dec 2026 00:22:22 +0000',
};

beforeEach(() => {
  vi.stubEnv('RAZORPAY_USD_TO_INR', '');
  platformSetting.findUnique.mockReset();
  platformSetting.upsert.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('getFxRate', () => {
  it('returns the live mid-market rate when the API responds', async () => {
    const fx = await freshFx();
    stubFetch(LIVE_PAYLOAD);
    const rate = await fx.getFxRate(true);
    expect(rate.rate).toBeCloseTo(93.154575, 4);
    expect(rate.source).toContain('open.er-api.com');
    expect(rate.nextUpdateAt).not.toBeNull();
  });

  it('falls back to the built-in constant when the API is unreachable', async () => {
    const fx = await freshFx();
    stubFetch({}, false);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    const rate = await fx.getFxRate(true);
    expect(rate.rate).toBe(fx.FX_FALLBACK_RATE);
    expect(rate.source).toContain('fallback');
  });

  it('rejects implausible rates from the API (corrupt payload protection)', async () => {
    const fx = await freshFx();
    stubFetch({ rates: { INR: 9315.0 } });
    const rate = await fx.getFxRate(true);
    expect(rate.rate).toBe(fx.FX_FALLBACK_RATE);
  });

  it('serves the last good rate on a later API failure (memory fallback)', async () => {
    const fx = await freshFx();
    stubFetch(LIVE_PAYLOAD);
    const first = await fx.getFxRate(true);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    const second = await fx.getFxRate(true);
    expect(second.rate).toBe(first.rate);
  });

  it('serves a fresh rate cached in PlatformSetting without calling the API', async () => {
    const stored = {
      key: 'fx_usd_inr',
      value: {
        rate: 94.25,
        source: 'open.er-api.com (mid-market, daily refresh)',
        fetchedAt: new Date().toISOString(),
        nextUpdateAt: new Date(Date.now() + 60_000).toISOString(),
      },
    };
    platformSetting.findUnique.mockResolvedValue(stored as never);
    const fx = await freshFx();
    stubFetch({ rates: { INR: 999.99 } });
    const rate = await fx.getFxRate();
    expect(rate.rate).toBe(94.25);
    expect(new Date(stored.value.nextUpdateAt).getTime()).toBeGreaterThan(Date.now());
  });
});

describe('billingUsdPerInr', () => {
  it('applies the bank conversion spread on top of the mid-market rate', async () => {
    const fx = await freshFx();
    stubFetch(LIVE_PAYLOAD);
    const billing = await fx.billingUsdPerInr();
    expect(billing).toBeCloseTo(93.154575 * 1.03, 2);
  });

  it('uses the manual RAZORPAY_USD_TO_INR override when set', async () => {
    const fx = await freshFx();
    stubFetch(LIVE_PAYLOAD);
    vi.stubEnv('RAZORPAY_USD_TO_INR', '101.5');
    expect(await fx.billingUsdPerInr()).toBe(101.5);
  });

  it('ignores a zero/blank override and uses the live rate', async () => {
    const fx = await freshFx();
    stubFetch(LIVE_PAYLOAD);
    expect(await fx.billingUsdPerInr()).toBeCloseTo(93.154575 * 1.03, 2);
  });
});
