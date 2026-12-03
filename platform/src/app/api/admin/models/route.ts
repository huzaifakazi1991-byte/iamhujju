import { prisma } from '@/lib/db';
import { handleError, ok, requireAdmin, readJson, fail } from '@/lib/api';
import { modelUpsertSchema } from '@/lib/validation';
import { computeUsageStats24h, emptyStats } from '@/lib/model-status';

export async function GET() {
  try {
    await requireAdmin();
    const [models, statsByModel] = await Promise.all([
      prisma.model.findMany({
        include: { Provider: { select: { name: true, enabled: true, lastTestAt: true, lastTestOk: true, lastTestDetail: true } } },
        orderBy: [{ displayOrder: 'asc' }, { displayName: 'asc' }],
      }),
      computeUsageStats24h(),
    ]);

    return ok({
      models: models.map((m) => {
        const s = statsByModel.get(m.id) ?? emptyStats();
        return {
          ...m,
          providerName: m.Provider.name,
          providerHealth: {
            enabled: m.Provider.enabled,
            lastTestAt: m.Provider.lastTestAt,
            lastTestOk: m.Provider.lastTestOk,
            lastTestDetail: m.Provider.lastTestDetail,
          },
          stats: {
            requests24h: s.requests24h,
            tokens24h: s.tokens24h,
            errors24h: s.errors24h,
            avgLatencyMs: s.avgLatencyMs,
          },
        };
      }),
    });
  } catch (err) { return handleError(err); }
}

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    const body = await readJson(req, modelUpsertSchema);
    const existing = await prisma.model.findUnique({ where: { slug: body.slug } });
    if (existing) return fail(409, `Model "${body.slug}" already exists. Edit it instead.`);
    const created = await prisma.model.create({ data: body });
    await prisma.adminAction.create({ data: { adminId: admin.id, action: 'create_model', targetType: 'model', targetId: created.id, details: { slug: created.slug } } });
    return ok({ model: created });
  } catch (err) { return handleError(err); }
}
