import { describe, expect, it } from 'vitest';
import { FLAT_COST as IMAGE_FLAT_COST, renderCostTokens, videoCapError } from '@/lib/gateway/render-pricing';

describe('renderCostTokens', () => {
  it('falls back to the kind default when no per-model override is set', () => {
    expect(renderCostTokens(null, 'image')).toBe(1000);
    expect(renderCostTokens(null, 'video')).toBe(8000);
  });

  it('uses the per-model flat cost when set', () => {
    expect(renderCostTokens(12000, 'video')).toBe(12000);
    expect(renderCostTokens(500, 'image')).toBe(500);
  });

  it('ignores zero and negative overrides in favour of the kind default', () => {
    expect(renderCostTokens(0, 'video')).toBe(8000);
  });

  it('exposes the kind defaults for other callers', () => {
    expect(IMAGE_FLAT_COST.image).toBe(1000);
    expect(IMAGE_FLAT_COST.video).toBe(8000);
  });
});

describe('videoCapError', () => {
  const uncapped = { name: 'Pro', dailyVideoRenders: 0, monthlyVideoRenders: 0 };

  it('passes renders through when the plan has no caps', () => {
    expect(videoCapError(uncapped, 999, 99999)).toBeNull();
  });

  it('blocks at the daily cap', () => {
    const plan = { name: 'Free', dailyVideoRenders: 3, monthlyVideoRenders: 30 };
    expect(videoCapError(plan, 2, 10)).toBeNull();
    expect(videoCapError(plan, 3, 10)).toMatch(/Daily video limit reached.*Free plan \(3 AI videos\/day\)/);
  });

  it('blocks at the monthly cap', () => {
    const plan = { name: 'Pro', dailyVideoRenders: 0, monthlyVideoRenders: 100 };
    expect(videoCapError(plan, 0, 99)).toBeNull();
    expect(videoCapError(plan, 0, 100)).toMatch(/Monthly video limit reached.*Pro plan \(100 AI videos\/month\)/);
  });

  it('daily cap fires before the monthly cap', () => {
    const plan = { name: 'Free', dailyVideoRenders: 3, monthlyVideoRenders: 30 };
    expect(videoCapError(plan, 3, 30)).toMatch(/Daily/);
  });
});
