import { handleError, ok } from '@/lib/api';
import { billingUsdPerInr, getFxRate } from '@/lib/fx';

export const dynamic = 'force-dynamic';

/** Public, cached FX snapshot — powers the pricing-page trust badge and any client display. */
export async function GET() {
  try {
    const fx = await getFxRate();
    return ok({
      usdInr: fx.rate,
      source: fx.source,
      fetchedAt: fx.fetchedAt,
      nextUpdateAt: fx.nextUpdateAt,
      billingUsdInr: await billingUsdPerInr(),
    });
  } catch (err) {
    return handleError(err);
  }
}
