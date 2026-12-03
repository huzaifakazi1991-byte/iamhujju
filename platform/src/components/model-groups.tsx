'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';

export type PublicModelRow = {
  id: string;
  slug: string;
  displayName: string;
  capability: string;
  provider: string;
  providerKind: string;
  contextWindow: number;
  maxOutputTokens: number;
  tierRequired: string;
  flatCostTokens: number | null;
  reliabilityScore: number | null;
  speedScore: number | null;
  intelligenceScore: number | null;
  status: { state: string; label: string; detail: string };
  stats: { requests24h: number; tokens24h: number; errors24h: number; avgLatencyMs: number | null };
};

export type ModelGroup = { capability: string; label: string; models: PublicModelRow[] };

const TIER_LABEL: Record<string, string> = { free: 'Free+', pro: 'Pro+', business: 'Business' };

const STATE_DOT: Record<string, string> = {
  live: 'bg-green-500',
  degraded: 'bg-amber-500',
  idle: 'bg-black/25 dark:bg-white/30',
  offline: 'bg-red-500',
};

const AVATAR_COLORS = ['bg-emerald-600', 'bg-sky-600', 'bg-violet-600', 'bg-amber-600', 'bg-rose-600', 'bg-teal-600', 'bg-indigo-600'];

const KNOWN_LOGOS = new Set(['gemini', 'google', 'openai', 'anthropic', 'mistral', 'deepseek', 'openrouter', 'perplexity']);

function avatarColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function ProviderLogo({ kind, name }: { kind: string; name: string }) {
  if (KNOWN_LOGOS.has(kind)) {
    return (
      <img
        src={`/logos/${kind}.svg`}
        alt=""
        aria-hidden
        className="h-5 w-5 shrink-0 rounded-[4px] object-contain"
        loading="lazy"
      />
    );
  }
  return (
    <span
      aria-hidden
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[10px] font-bold text-white ${avatarColor(name)}`}
    >
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

function ScoreBar({ value, tone, compact = false }: { value: number | null; tone: 'reliability' | 'speed' | 'intelligence'; compact?: boolean }) {
  const color = tone === 'reliability' ? 'bg-green-500' : tone === 'speed' ? 'bg-sky-500' : 'bg-purple-500';
  const label = tone === 'reliability' ? 'Rel' : tone === 'speed' ? 'Spd' : 'Int';
  if (value == null) {
    return (
      <div className={`flex items-center gap-1.5 ${compact ? 'text-[11px]' : 'text-xs'}`} title={`${tone}: no benchmark score entered yet`}>
        <span className="text-body-soft w-7">{label}</span>
        <span className="text-body-soft">—</span>
      </div>
    );
  }
  return (
    <div className={`flex items-center gap-1.5 ${compact ? 'text-[11px]' : 'text-xs'}`} title={`${tone}: ${value}/100`}>
      <span className="text-body-soft w-7">{label}</span>
      <div className={`overflow-hidden rounded-full bg-black/10 dark:bg-white/10 ${compact ? 'h-1 w-12' : 'h-1.5 w-16'}`}>
        <div className={`h-full rounded-full ${color}`} style={{ width: `${value}%` }} />
      </div>
      <span className="w-6 text-right font-mono">{value}</span>
    </div>
  );
}

function fmtLatency(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`;
}

function usageCell(stats: PublicModelRow['stats']): string {
  if (stats.requests24h === 0) return '—';
  const parts = [`${stats.requests24h.toLocaleString('en-IN')} req`];
  if (stats.avgLatencyMs != null) parts.push(`avg ${fmtLatency(stats.avgLatencyMs)}`);
  if (stats.tokens24h > 0) parts.push(`${formatTokens(stats.tokens24h)} tok`);
  return parts.join(' · ');
}

function formatTokens(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function priceLabel(capability: string, flatCostTokens: number | null): string {
  if (capability === 'image') return `${(flatCostTokens ?? 1000).toLocaleString('en-IN')} tokens / image`;
  if (capability === 'video') return `${(flatCostTokens ?? 8000).toLocaleString('en-IN')} tokens / video`;
  return 'Per-token (input + output)';
}

export function ModelGroups({ groups }: { groups: ModelGroup[] }) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(groups.map((g) => g.capability)));

  const allExpanded = useMemo(() => collapsed.size === 0, [collapsed]);

  function toggle(cap: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(cap)) next.delete(cap);
      else next.add(cap);
      return next;
    });
  }

  return (
    <div>
      <div className="mt-5 flex justify-end">
        <button
          type="button"
          onClick={() => setCollapsed(allExpanded ? new Set(groups.map((g) => g.capability)) : new Set())}
          className="text-body-soft hover:text-leaf-deep dark:hover:text-leaf rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors"
        >
          {allExpanded ? 'Collapse all' : 'Expand all'}
        </button>
      </div>

      {groups.map((g) => {
        const isCollapsed = collapsed.has(g.capability);
        const enabledCount = g.models.length;
        return (
          <section key={g.capability} className="mt-4">
            <button
              type="button"
              onClick={() => toggle(g.capability)}
              aria-expanded={!isCollapsed}
              className="glass flex w-full items-center justify-between rounded-2xl px-5 py-4 text-left transition-shadow hover:shadow-md"
            >
              <span className="flex items-center gap-3">
                <span
                  className={`text-body-soft inline-block text-xs transition-transform duration-200 ${isCollapsed ? '' : 'rotate-90'}`}
                  aria-hidden
                >
                  ▶
                </span>
                <span className="text-h2 text-lg font-semibold">{g.label}</span>
              </span>
              <span className="text-body-soft text-caption rounded-full bg-black/5 px-3 py-1 font-mono dark:bg-white/10">
                {enabledCount} model{enabledCount === 1 ? '' : 's'}
              </span>
            </button>

            {!isCollapsed && (
              <div className="glass mt-3 overflow-x-auto rounded-2xl">
                <table className="w-full min-w-[860px] text-sm">
                  <thead>
                    <tr className="border-b border-black/8 text-left text-caption dark:border-white/10">
                      <th className="px-3 py-3">Model</th>
                      <th className="px-3 py-3">Status</th>
                      <th className="px-3 py-3">Benchmarks</th>
                      <th className="px-3 py-3">Usage (24h)</th>
                      <th className="px-3 py-3">Price</th>
                      <th className="px-3 py-3 pr-4" aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {g.models.map((m) => {
                      const scores = [m.reliabilityScore, m.speedScore, m.intelligenceScore].filter((v): v is number => v != null);
                      const avg = scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
                      const hasScores = scores.length > 0;
                      const mode = m.capability === 'chat' ? 'Sync · SSE' : 'Async job';
                      const ctx = m.capability === 'chat' ? ` · ${formatTokens(m.contextWindow)} ctx` : '';
                      return (
                        <tr key={m.id} className="border-b border-black/5 last:border-0 align-top dark:border-white/5">
                          <td className="px-3 py-3">
                            <div className="flex items-center gap-2.5">
                              <ProviderLogo kind={m.providerKind} name={m.provider} />
                              <div className="min-w-0">
                                <div className="truncate font-medium">{m.displayName}</div>
                                <span className="text-body-soft font-mono text-xs">{m.slug}</span>
                              </div>
                            </div>
                            <div className="text-body-soft mt-0.5 ml-[30px] text-xs">{m.provider} · {mode}{ctx}</div>
                          </td>
                          <td className="px-3 py-3">
                            <span
                              className="inline-flex items-center gap-1.5 whitespace-nowrap"
                              title={`${m.status.label} — ${m.status.detail}`}
                            >
                              <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${STATE_DOT[m.status.state] ?? STATE_DOT.idle}`} />
                              {m.status.label}
                            </span>
                          </td>
                          <td className="px-3 py-3">
                            {hasScores ? (
                              <div className="space-y-1">
                                <ScoreBar value={m.reliabilityScore} tone="reliability" compact />
                                <ScoreBar value={m.speedScore} tone="speed" compact />
                                <ScoreBar value={m.intelligenceScore} tone="intelligence" compact />
                                <div className="text-[11px] font-semibold">Avg {avg!.toFixed(1)}</div>
                              </div>
                            ) : (
                              <span className="text-body-soft text-xs" title="No benchmark scores published yet">—</span>
                            )}
                          </td>
                          <td className="text-body-soft px-3 py-3 text-xs whitespace-nowrap">{usageCell(m.stats)}</td>
                          <td className="px-3 py-3">
                            <div className="whitespace-nowrap">{priceLabel(m.capability, m.flatCostTokens)}</div>
                            <span className="text-caption mt-1 inline-block rounded-full bg-black/5 px-2 py-0.5 text-[11px] dark:bg-white/10">
                              {TIER_LABEL[m.tierRequired] ?? m.tierRequired}
                            </span>
                          </td>
                          <td className="px-3 py-3 pr-4 text-right">
                            {m.capability === 'chat' && (
                              <Link
                                href={`/playground?model=${encodeURIComponent(m.slug)}`}
                                className="inline-flex items-center rounded-full bg-leaf-deep px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-leaf dark:bg-leaf dark:hover:bg-leaf-glow dark:text-ink"
                              >
                                Chat
                              </Link>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
