/**
 * Margin doctrine pins — the pricing must stay profitable AND undercut the
 * MuAPI benchmark (Wan 2.2 T2V = $0.30/video) at every token-pack price.
 *
 * GPU cost basis: 24 GB RTX-4090-class serverless @ $1.34/hr (lib/gpu-cost),
 * warm render latencies observed in production (image 5–10s, video 60–120s).
 */
import { describe, expect, it } from 'vitest';
import { FLAT_COST, renderCostTokens } from '@/lib/gateway/render-pricing';
import { GPU_COST_FALLBACK, GPU_COST_RATES_DEFAULT } from '@/lib/gpu-cost';
import { TOPUP_PACKS } from '@/lib/topup';
import { USD_PER_INR } from '@/lib/plans';
import { FX_COST_SPREAD_PCT } from '@/lib/fx';

const MUAPI_VIDEO_USD = 0.3;
const GPU_USD_PER_HOUR = GPU_COST_RATES_DEFAULT['runpod-serverless'].usdPerHour;

function gpuCostInr(gpuSeconds: number): number {
  return (gpuSeconds / 3600) * GPU_USD_PER_HOUR * USD_PER_INR;
}

describe('margin doctrine', () => {
  it('keeps the flat render costs at the undercut position (image 1,000 / video 8,000)', () => {
    expect(FLAT_COST.image).toBe(1_000);
    expect(FLAT_COST.video).toBe(8_000);
    expect(renderCostTokens(null, 'video')).toBe(8_000);
    expect(renderCostTokens(12_000, 'video')).toBe(12_000); // per-model override still wins
  });

  it('video revenue beats GPU cost on every top-up pack, warm and cold', () => {
    const coldStartSeconds = 180; // worst-case serverless cold boot inside latency
    for (const pack of TOPUP_PACKS) {
      const tokenInr = pack.inrPaise / pack.tokens / 100; // ₹ per token
      const videoRevenueInr = FLAT_COST.video * tokenInr;
      // warm 120s + one cold start in the same window
      const costWarm = gpuCostInr(120);
      const costCold = gpuCostInr(120 + coldStartSeconds);
      expect(videoRevenueInr, `${pack.name} video margin`).toBeGreaterThan(costWarm * 1.3);
      expect(videoRevenueInr, `${pack.name} video margin (incl. cold start)`).toBeGreaterThan(costCold);
    }
  });

  it('image revenue beats GPU cost on every top-up pack', () => {
    for (const pack of TOPUP_PACKS) {
      const tokenInr = pack.inrPaise / pack.tokens / 100; // ₹ per token
      const imageRevenueInr = FLAT_COST.image * tokenInr;
      expect(imageRevenueInr, `${pack.name} image margin`).toBeGreaterThan(gpuCostInr(10) * 1.5);
    }
  });

  it('video undercuts the MuAPI benchmark by at least 30% even at the worst token rate', () => {
    const worstPack = TOPUP_PACKS.reduce((a, b) => (b.inrPaise / b.tokens < a.inrPaise / a.tokens ? b : a));
    const ourVideoInr = FLAT_COST.video * (worstPack.inrPaise / worstPack.tokens / 100);
    const muapiInr = MUAPI_VIDEO_USD * USD_PER_INR;
    expect(ourVideoInr).toBeLessThan(muapiInr * 0.7);
  });

  it('billing spread stays a thin, disclosed surcharge (3%)', () => {
    expect(FX_COST_SPREAD_PCT).toBe(3);
  });

  it('GPU cost defaults are sane and a fallback exists for unknown providers', () => {
    expect(GPU_USD_PER_HOUR).toBeGreaterThan(0);
    expect(GPU_USD_PER_HOUR).toBeLessThan(5);
    expect(GPU_COST_FALLBACK.usdPerHour).toBeGreaterThan(0);
  });
});
