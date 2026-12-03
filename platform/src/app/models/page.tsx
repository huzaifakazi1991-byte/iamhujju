import Link from 'next/link';
import { unstable_cache } from 'next/cache';
import { Nav } from '@/components/nav';
import { SiteFooter } from '@/components/site-footer';
import { ModelGroups, type ModelGroup, type PublicModelRow } from '@/components/model-groups';
import { prisma } from '@/lib/db';
import { computeUsageStats24h, deriveModelStatus } from '@/lib/model-status';

export const dynamic = 'force-dynamic';

// The page stays fully server-rendered, but its (slow, DB-bound) data load is
// cached for 5 minutes — repeat visits from crawlers and customers are served
// fast even when the database connection is cold.
const getPublicModelRows = unstable_cache(
  async (): Promise<PublicModelRow[]> => {
    const [models, statsByModel] = await Promise.all([
      prisma.model.findMany({
        where: { adminEnabled: true, Provider: { enabled: true } },
        include: { Provider: { select: { name: true, enabled: true, kind: true, lastTestAt: true, lastTestOk: true } } },
        orderBy: [{ capability: 'asc' }, { displayOrder: 'asc' }, { displayName: 'asc' }],
      }),
      computeUsageStats24h(),
    ]);
    const now = new Date();
    return models.map((m) => {
      const stats = statsByModel.get(m.id) ?? { requests24h: 0, tokens24h: 0, errors24h: 0, avgLatencyMs: null };
      return {
        id: m.id,
        slug: m.slug,
        displayName: m.displayName,
        capability: m.capability,
        provider: m.Provider.name,
        providerKind: m.Provider.kind,
        contextWindow: m.contextWindow,
        maxOutputTokens: m.maxOutputTokens,
        tierRequired: m.tierRequired,
        flatCostTokens: m.flatCostTokens,
        reliabilityScore: m.reliabilityScore,
        speedScore: m.speedScore,
        intelligenceScore: m.intelligenceScore,
        status: deriveModelStatus(m.Provider, stats, now),
        stats,
      };
    });
  },
  ['public-model-rows'],
  { revalidate: 300, tags: ['models-page'] },
);

export const metadata = {
  title: 'Models — IamHujju AI Gateway',
  description: 'Every enabled model on the IamHujju gateway: live status, benchmark scores, real 24h usage, context window, and token price.',
};

const CAP_LABEL: Record<string, string> = { chat: '💬 Chat', image: '🖼️ Image', video: '🎬 Video', agent: '🤖 Agent', embedding: '🧭 Embedding', tts: '🔊 TTS' };

export default async function ModelsPage() {
  const models = await getPublicModelRows();

  const groups = new Map<string, ModelGroup>();
  for (const m of models) {
    const g = groups.get(m.capability) ?? { capability: m.capability, label: CAP_LABEL[m.capability] ?? m.capability, models: [] };
    g.models.push(m);
    groups.set(m.capability, g);
  }

  return (
    <div className="min-h-screen">
      <Nav />
      <main className="hero-glow px-4 pb-24 pt-16 sm:px-6">
        <div className="mx-auto max-w-6xl">
          <h1 className="text-h1 text-center">Models</h1>
          <p className="text-body-soft mx-auto mt-4 max-w-2xl text-center text-lg">
            Every model currently enabled on the gateway — with live status and real 24-hour usage, straight from our
            database. Availability depends on your{' '}
            <Link href="/pricing" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">plan tier</Link>.
          </p>

          <div className="glass mx-auto mt-6 max-w-3xl rounded-2xl p-5">
            <p className="text-body-soft text-sm leading-relaxed">
              <span className="font-semibold text-ink-soft dark:text-cream">How status works:</span> each model&apos;s
              status is computed only from real signals — the latest provider connectivity test and actual request
              success rates over the last 24 hours.{' '}
              <span className="inline-flex items-center gap-1.5"><span className="inline-block h-2 w-2 rounded-full bg-green-500" /> Live</span> ·{' '}
              <span className="inline-flex items-center gap-1.5"><span className="inline-block h-2 w-2 rounded-full bg-amber-500" /> Degraded</span> ·{' '}
              <span className="inline-flex items-center gap-1.5"><span className="inline-block h-2 w-2 rounded-full bg-black/25 dark:bg-white/30" /> Idle (no data yet)</span>.
              Benchmark scores are operator-verified 0–100 values; &ldquo;—&rdquo; means no score has been published yet.
            </p>
          </div>

          <ModelGroups groups={[...groups.values()]} />

          {models.length === 0 && (
            <p className="text-body-soft mt-16 text-center">No models are enabled right now — check back shortly.</p>
          )}

          <section className="mt-16">
            <div className="glass rounded-2xl p-7">
              <h2 className="text-h2">Model identifiers</h2>
              <p className="text-body-soft mt-3 leading-relaxed">
                You call models by their exact slug (shown under each name above), e.g.{' '}
                <code className="rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">gemini-3.5-flash-lite</code>.
                Upstream-hosted models use their provider model id as the slug — e.g. fal.ai models look
                like{' '}<code className="rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">fal-ai/flux-pro/v1.1</code>{' '}
                and are invoked by that exact string.
                Stable alias routing (<code className="rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">chat.best</code>,{' '}
                <code className="rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">chat.cheap</code>,{' '}
                <code className="rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">image.best</code>) is on the{' '}
                <Link href="/product" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">roadmap</Link> — when it
                ships, aliases will resolve to the best enabled model per class so your integration survives provider swaps.
              </p>
            </div>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
