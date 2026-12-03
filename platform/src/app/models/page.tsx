import Link from 'next/link';
import { Nav } from '@/components/nav';
import { SiteFooter } from '@/components/site-footer';
import { prisma } from '@/lib/db';
import { formatTokens } from '@/lib/plans';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Models — IamHujju AI Gateway',
  description: 'Every enabled model on the IamHujju gateway: provider, modality, sync/async behaviour, context window, and token price.',
};

const CAP_LABEL: Record<string, string> = { chat: '💬 Chat', image: '🖼️ Image', video: '🎬 Video' };
const TIER_LABEL: Record<string, string> = { free: 'Free+', pro: 'Pro+', business: 'Business' };

function priceLabel(capability: string, flatCostTokens: number | null): string {
  if (capability === 'image') return `${(flatCostTokens ?? 1000).toLocaleString('en-IN')} tokens / image`;
  if (capability === 'video') return `${(flatCostTokens ?? 8000).toLocaleString('en-IN')} tokens / video`;
  return 'Per-token (input + output)';
}

export default async function ModelsPage() {
  const models = await prisma.model.findMany({
    where: { adminEnabled: true, Provider: { enabled: true } },
    include: { Provider: { select: { name: true } } },
    orderBy: [{ capability: 'asc' }, { displayOrder: 'asc' }, { displayName: 'asc' }],
  });

  const groups = new Map<string, typeof models>();
  for (const m of models) {
    const list = groups.get(m.capability) ?? [];
    list.push(m);
    groups.set(m.capability, list);
  }

  return (
    <div className="min-h-screen">
      <Nav />
      <main className="hero-glow px-4 pb-24 pt-16 sm:px-6">
        <div className="mx-auto max-w-6xl">
          <h1 className="text-h1 text-center">Models</h1>
          <p className="text-body-soft mx-auto mt-4 max-w-2xl text-center text-lg">
            Every model currently enabled on the gateway, straight from our database. Availability depends on your{' '}
            <Link href="/pricing" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">plan tier</Link>.
          </p>

          {[...groups.entries()].map(([cap, list]) => (
            <section key={cap} className="mt-14">
              <h2 className="text-h2">{CAP_LABEL[cap] ?? cap}</h2>
              <div className="glass mt-5 overflow-x-auto rounded-2xl">
                <table className="w-full min-w-[720px] text-sm">
                  <thead>
                    <tr className="border-b border-black/8 text-left text-caption dark:border-white/10">
                      <th className="px-4 py-3">Model</th>
                      <th className="px-4 py-3">Provider</th>
                      <th className="px-4 py-3">Mode</th>
                      <th className="px-4 py-3">Streaming</th>
                      <th className="px-4 py-3">Context</th>
                      <th className="px-4 py-3">Max output</th>
                      <th className="px-4 py-3">Price</th>
                      <th className="px-4 py-3">Tier</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((m) => (
                      <tr key={m.id} className="border-b border-black/5 last:border-0 dark:border-white/5">
                        <td className="px-4 py-3 font-medium">
                          {m.displayName}
                          <span className="text-body-soft ml-2 font-mono text-xs">{m.slug}</span>
                        </td>
                        <td className="text-body-soft px-4 py-3">{m.Provider.name}</td>
                        <td className="px-4 py-3">{cap === 'chat' ? 'Sync' : 'Async job'}</td>
                        <td className="px-4 py-3">{cap === 'chat' ? 'Yes (SSE)' : '—'}</td>
                        <td className="text-body-soft px-4 py-3">{cap === 'chat' ? `${formatTokens(m.contextWindow)} tokens` : '—'}</td>
                        <td className="text-body-soft px-4 py-3">{cap === 'chat' ? `${formatTokens(m.maxOutputTokens)} tokens` : cap === 'video' ? 'Short clips' : 'Up to 1K px'}</td>
                        <td className="px-4 py-3">{priceLabel(m.capability, m.flatCostTokens)}</td>
                        <td className="px-4 py-3">{TIER_LABEL[m.tierRequired] ?? m.tierRequired}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}

          {models.length === 0 && (
            <p className="text-body-soft mt-16 text-center">No models are enabled right now — check back shortly.</p>
          )}

          <section className="mt-16">
            <div className="glass rounded-2xl p-7">
              <h2 className="text-h2">Model identifiers</h2>
              <p className="text-body-soft mt-3 leading-relaxed">
                You call models by their exact slug (shown next to each name above), e.g.{' '}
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
