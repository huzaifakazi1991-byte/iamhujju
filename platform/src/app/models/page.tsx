import Link from 'next/link';
import { Nav } from '@/components/nav';
import { SiteFooter } from '@/components/site-footer';
import { prisma } from '@/lib/db';
import { formatTokens } from '@/lib/plans';
import { computeUsageStats24h, deriveModelStatus, emptyStats, type ModelStats } from '@/lib/model-status';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Models — IamHujju AI Gateway',
  description: 'Every enabled model on the IamHujju gateway: live status, benchmark scores, real 24h usage, context window, and token price.',
};

const CAP_LABEL: Record<string, string> = { chat: '💬 Chat', image: '🖼️ Image', video: '🎬 Video', agent: '🤖 Agent', embedding: '🧭 Embedding', tts: '🔊 TTS' };
const TIER_LABEL: Record<string, string> = { free: 'Free+', pro: 'Pro+', business: 'Business' };

const STATE_DOT: Record<string, string> = {
  live: 'bg-green-500',
  degraded: 'bg-amber-500',
  idle: 'bg-black/25 dark:bg-white/30',
  offline: 'bg-red-500',
};

function priceLabel(capability: string, flatCostTokens: number | null): string {
  if (capability === 'image') return `${(flatCostTokens ?? 1000).toLocaleString('en-IN')} tokens / image`;
  if (capability === 'video') return `${(flatCostTokens ?? 8000).toLocaleString('en-IN')} tokens / video`;
  return 'Per-token (input + output)';
}

function fmtLatency(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`;
}

function ScoreBar({ value, tone }: { value: number | null; tone: 'reliability' | 'speed' | 'intelligence' }) {
  const color = tone === 'reliability' ? 'bg-green-500' : tone === 'speed' ? 'bg-sky-500' : 'bg-purple-500';
  if (value == null) {
    return <span className="text-body-soft text-xs" title="No benchmark score entered yet">—</span>;
  }
  return (
    <div className="flex items-center gap-2" title={`${tone}: ${value}/100`}>
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${value}%` }} />
      </div>
      <span className="w-7 text-right font-mono text-xs">{value}</span>
    </div>
  );
}

function usageCell(stats: ModelStats): string {
  if (stats.requests24h === 0) return '—';
  const parts = [`${stats.requests24h.toLocaleString('en-IN')} req`];
  if (stats.avgLatencyMs != null) parts.push(`avg ${fmtLatency(stats.avgLatencyMs)}`);
  if (stats.tokens24h > 0) parts.push(`${formatTokens(stats.tokens24h)} tok`);
  return parts.join(' · ');
}

export default async function ModelsPage() {
  const [models, statsByModel] = await Promise.all([
    prisma.model.findMany({
      where: { adminEnabled: true, Provider: { enabled: true } },
      include: { Provider: { select: { name: true, enabled: true, lastTestAt: true, lastTestOk: true } } },
      orderBy: [{ capability: 'asc' }, { displayOrder: 'asc' }, { displayName: 'asc' }],
    }),
    computeUsageStats24h(),
  ]);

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
            Every model currently enabled on the gateway — with live status and real 24-hour usage, straight from our
            database. Availability depends on your{' '}
            <Link href="/pricing" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">plan tier</Link>.
          </p>

          <div className="glass mx-auto mt-6 max-w-3xl rounded-2xl p-5">
            <p className="text-body-soft text-sm leading-relaxed">
              <span className="font-semibold text-ink-soft dark:text-cream">How status works:</span> each model&apos;s
              status is computed only from real signals — the latest provider connectivity test and actual request
              success rates over the last 24 hours.{' '}
              <span className="inline-flex items-center gap-1.5"><span className={`inline-block h-2 w-2 rounded-full ${STATE_DOT.live}`} /> Live</span> ·{' '}
              <span className="inline-flex items-center gap-1.5"><span className={`inline-block h-2 w-2 rounded-full ${STATE_DOT.degraded}`} /> Degraded</span> ·{' '}
              <span className="inline-flex items-center gap-1.5"><span className={`inline-block h-2 w-2 rounded-full ${STATE_DOT.idle}`} /> Idle (no data yet)</span>.
              Benchmark scores are operator-verified 0–100 values; &ldquo;—&rdquo; means no score has been published yet.
            </p>
          </div>

          {[...groups.entries()].map(([cap, list]) => (
            <section key={cap} className="mt-14">
              <h2 className="text-h2">{CAP_LABEL[cap] ?? cap}</h2>
              <div className="glass mt-5 overflow-x-auto rounded-2xl">
                <table className="w-full min-w-[1040px] text-sm">
                  <thead>
                    <tr className="border-b border-black/8 text-left text-caption dark:border-white/10">
                      <th className="px-4 py-3">Model</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Reliability</th>
                      <th className="px-4 py-3">Speed</th>
                      <th className="px-4 py-3">Intelligence</th>
                      <th className="px-4 py-3">Avg score</th>
                      <th className="px-4 py-3">Usage (24h)</th>
                      <th className="px-4 py-3">Context</th>
                      <th className="px-4 py-3">Price</th>
                      <th className="px-4 py-3">Tier</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((m) => {
                      const stats = statsByModel.get(m.id) ?? emptyStats();
                      const status = deriveModelStatus(m.Provider, stats);
                      const scores = [m.reliabilityScore, m.speedScore, m.intelligenceScore].filter((v): v is number => v != null);
                      const avg = scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
                      const mode = cap === 'chat' ? 'Sync · SSE streaming' : 'Async job';
                      return (
                        <tr key={m.id} className="border-b border-black/5 last:border-0 dark:border-white/5">
                          <td className="px-4 py-3">
                            <div className="font-medium">{m.displayName}</div>
                            <span className="text-body-soft font-mono text-xs">{m.slug}</span>
                            <div className="text-body-soft mt-0.5 text-xs">{m.Provider.name} · {mode}</div>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className="inline-flex items-center gap-1.5 whitespace-nowrap"
                              title={`${status.label} — ${status.detail}`}
                            >
                              <span className={`inline-block h-2 w-2 rounded-full ${STATE_DOT[status.state]}`} />
                              {status.label}
                            </span>
                          </td>
                          <td className="px-4 py-3"><ScoreBar value={m.reliabilityScore} tone="reliability" /></td>
                          <td className="px-4 py-3"><ScoreBar value={m.speedScore} tone="speed" /></td>
                          <td className="px-4 py-3"><ScoreBar value={m.intelligenceScore} tone="intelligence" /></td>
                          <td className="px-4 py-3 font-mono">{avg != null ? avg.toFixed(1) : '—'}</td>
                          <td className="text-body-soft px-4 py-3 whitespace-nowrap">{usageCell(stats)}</td>
                          <td className="text-body-soft px-4 py-3">{cap === 'chat' ? `${formatTokens(m.contextWindow)} tok` : '—'}</td>
                          <td className="px-4 py-3 whitespace-nowrap">{priceLabel(m.capability, m.flatCostTokens)}</td>
                          <td className="px-4 py-3">{TIER_LABEL[m.tierRequired] ?? m.tierRequired}</td>
                        </tr>
                      );
                    })}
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
