import type { ImageKind } from '@/lib/gateway/types';

export const FLAT_COST: Record<ImageKind, number> = { image: 1000, video: 8000 };

/** Token price for a successful render: per-model override wins, else kind default. */
export function renderCostTokens(flatCostTokens: number | null, kind: ImageKind): number {
  if (flatCostTokens !== null && flatCostTokens > 0) return flatCostTokens;
  return FLAT_COST[kind];
}

/** Returns the cap-violation error message, or null when the render may proceed. */
export function videoCapError(
  plan: { name: string; dailyVideoRenders: number; monthlyVideoRenders: number },
  completedToday: number,
  completedThisMonth: number,
): string | null {
  if (plan.dailyVideoRenders > 0 && completedToday >= plan.dailyVideoRenders) {
    return `Daily video limit reached on the ${plan.name} plan (${plan.dailyVideoRenders} AI videos/day). Upgrade your plan or try again tomorrow.`;
  }
  if (plan.monthlyVideoRenders > 0 && completedThisMonth >= plan.monthlyVideoRenders) {
    return `Monthly video limit reached on the ${plan.name} plan (${plan.monthlyVideoRenders} AI videos/month). Upgrade your plan for more.`;
  }
  return null;
}
