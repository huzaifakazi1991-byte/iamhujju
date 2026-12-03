'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Nav } from '@/components/nav';
import { useToast } from '@/components/toast';
import { api } from '@/lib/client';

type ProviderHealth = { enabled: boolean; lastTestAt: string | null; lastTestOk: boolean | null; lastTestDetail: string | null };
type ModelStats = { requests24h: number; tokens24h: number; errors24h: number; avgLatencyMs: number | null };
type ModelRow = {
  id: string; providerId: string; slug: string; displayName: string; capability: string; contextWindow: number; maxOutputTokens: number;
  costPer1kInput: string | number; costPer1kOutput: string | number; flatCostTokens: number | null; tierRequired: string; adminEnabled: boolean; displayOrder: number;
  reliabilityScore: number | null; speedScore: number | null; intelligenceScore: number | null;
  provider?: { name: string };
  providerName?: string;
  providerHealth?: ProviderHealth;
  stats?: ModelStats;
};
type Provider = { id: string; name: string; enabled: boolean; keyConfigured: boolean };

const EMPTY = {
  providerId: '', slug: '', displayName: '', capability: 'chat', contextWindow: 8192, maxOutputTokens: 4096,
  costPer1kInput: 0, costPer1kOutput: 0, flatCostTokens: null as number | null, tierRequired: 'free', displayOrder: 0,
  reliabilityScore: null as number | null, speedScore: null as number | null, intelligenceScore: null as number | null,
};

const ABILITY_ORDER = ['chat', 'image', 'video', 'agent', 'embedding', 'tts'] as const;
const ABILITY_META: Record<string, { name: string; icon: string }> = {
  chat: { name: 'Chat', icon: '💬' },
  image: { name: 'Image', icon: '🖼️' },
  video: { name: 'Video', icon: '🎬' },
  agent: { name: 'Agent', icon: '🤖' },
  embedding: { name: 'Embedding', icon: '🧭' },
  tts: { name: 'Speech / TTS', icon: '🔊' },
};

function capabilityGroup(capability: string): string {
  return ABILITY_ORDER.includes(capability as (typeof ABILITY_ORDER)[number]) ? capability : 'chat';
}

function ScoreBar({ value, tone }: { value: number | null; tone: 'reliability' | 'speed' | 'intelligence' }) {
  if (value == null) {
    return <span className="text-xs text-ink-soft dark:text-white/40" title="No benchmark score entered yet">—</span>;
  }
  const bar = { reliability: 'bg-green-500', speed: 'bg-sky-500', intelligence: 'bg-purple-500' }[tone];
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className="flex items-center gap-2" title={`${tone}: ${value}/100`}>
      <div className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
        <div className={`h-full rounded-full ${bar}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-7 text-right font-mono text-xs">{pct}</span>
    </div>
  );
}

function avgScore(m: ModelRow): number | null {
  const vals = [m.reliabilityScore, m.speedScore, m.intelligenceScore].filter((v): v is number => v != null);
  return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}

function ToggleSwitch({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${on ? 'bg-green-500' : 'bg-black/20 dark:bg-white/25'}`}
    >
      <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${on ? 'translate-x-[1.15rem]' : 'translate-x-0.5'}`} />
    </button>
  );
}

export default function AdminModelsPage() {
  const { toast } = useToast();
  const [models, setModels] = useState<ModelRow[] | null>(null);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [form, setForm] = useState({ ...EMPTY, adminEnabled: true });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [live, setLive] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const firstLoad = useRef(true);

  const load = useCallback(
    async (silent = false) => {
      try {
        const [m, p] = await Promise.all([
          api<{ models: ModelRow[] }>('/api/admin/models'),
          api<{ providers: Provider[] }>('/api/admin/providers'),
        ]);
        setModels(m.models);
        setProviders(p.providers);
        setForm((f) => ({ ...f, providerId: f.providerId || p.providers[0]?.id || '' }));
        if (firstLoad.current) {
          firstLoad.current = false;
          setLive(true);
        }
      } catch (err) {
        if (!silent) toast(err instanceof Error ? err.message : 'Load failed', 'error');
      }
    },
    [toast],
  );

  useEffect(() => {
    load();
    const t = setInterval(() => load(true), 20000);
    return () => clearInterval(t);
  }, [load]);

  const groups = useMemo(() => {
    const byAbility = new Map<string, ModelRow[]>();
    for (const m of models ?? []) {
      const key = capabilityGroup(m.capability);
      const list = byAbility.get(key) ?? [];
      list.push(m);
      byAbility.set(key, list);
    }
    const keys = [...new Set([...ABILITY_ORDER, ...byAbility.keys()])];
    return keys
      .filter((k) => (byAbility.get(k)?.length ?? 0) > 0)
      .map((key) => {
        const list = (byAbility.get(key) ?? []).sort((a, b) => a.displayOrder - b.displayOrder || a.displayName.localeCompare(b.displayName));
        const meta = ABILITY_META[key] ?? { name: key, icon: '📦' };
        return { key, name: meta.name, icon: meta.icon, models: list };
      });
  }, [models]);

  function resetForm() {
    setEditingId(null);
    setForm({ ...EMPTY, adminEnabled: true, providerId: providers[0]?.id ?? '' });
  }

  function startEdit(m: ModelRow) {
    setEditingId(m.id);
    setForm({
      providerId: m.providerId,
      slug: m.slug,
      displayName: m.displayName,
      capability: m.capability ?? 'chat',
      contextWindow: m.contextWindow,
      maxOutputTokens: m.maxOutputTokens,
      costPer1kInput: Number(m.costPer1kInput),
      costPer1kOutput: Number(m.costPer1kOutput),
      flatCostTokens: m.flatCostTokens,
      tierRequired: m.tierRequired,
      displayOrder: m.displayOrder,
      adminEnabled: m.adminEnabled,
      reliabilityScore: m.reliabilityScore,
      speedScore: m.speedScore,
      intelligenceScore: m.intelligenceScore,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      if (editingId) {
        const { slug: _slug, ...patch } = form;
        await api(`/api/admin/models/${editingId}`, { method: 'PATCH', body: JSON.stringify(patch) });
        toast(`Model "${form.displayName}" updated.`, 'success');
      } else {
        await api('/api/admin/models', { method: 'POST', body: JSON.stringify(form) });
        toast(`Model "${form.slug}" created.`, 'success');
      }
      resetForm();
      await load(true);
    } catch (err) {
      toast(err instanceof Error ? err.message : editingId ? 'Update failed' : 'Create failed', 'error');
    } finally {
      setLoading(false);
    }
  }

  async function toggle(m: ModelRow) {
    try {
      await api(`/api/admin/models/${m.id}`, { method: 'PATCH', body: JSON.stringify({ adminEnabled: !m.adminEnabled }) });
      await load(true);
    } catch (err) { toast(err instanceof Error ? err.message : 'Update failed', 'error'); }
  }

  async function remove(m: ModelRow) {
    if (!confirm(`Delete model "${m.slug}"?`)) return;
    try {
      await api(`/api/admin/models/${m.id}`, { method: 'DELETE' });
      toast('Model deleted.', 'success');
      await load(true);
    } catch (err) { toast(err instanceof Error ? err.message : 'Delete failed', 'error'); }
  }

  function toggleGroup(key: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function scoreCell(m: ModelRow) {
    const avg = avgScore(m);
    if (avg == null) return <span className="text-xs text-ink-soft dark:text-white/40">—</span>;
    return <span className="font-mono text-sm font-semibold">{avg.toFixed(1)}</span>;
  }

  function healthPill(m: ModelRow) {
    const h = m.providerHealth;
    if (!h) return <span className="text-xs text-ink-soft dark:text-white/40">—</span>;
    if (h.lastTestOk === true) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-700 dark:bg-green-900 dark:text-green-200" title={h.lastTestDetail ?? ''}>
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-500" /> healthy
        </span>
      );
    }
    if (h.lastTestOk === false) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-700 dark:bg-red-900 dark:text-red-200" title={h.lastTestDetail ?? ''}>
          <span className="h-1.5 w-1.5 rounded-full bg-red-500" /> failing
        </span>
      );
    }
    return <span className="inline-flex items-center gap-1.5 rounded-full bg-black/10 px-2.5 py-1 text-xs font-semibold text-ink-soft dark:bg-white/10 dark:text-white/50"><span className="h-1.5 w-1.5 rounded-full bg-gray-400" /> untested</span>;
  }

  function loadCell(m: ModelRow) {
    const s = m.stats;
    if (!s) return <span className="text-xs text-ink-soft dark:text-white/40">—</span>;
    const errPct = s.requests24h > 0 ? Math.round((s.errors24h / s.requests24h) * 100) : 0;
    return (
      <span className="whitespace-nowrap text-xs" title={`${s.tokens24h.toLocaleString()} tokens in the last 24 h`}>
        <span className="font-semibold">{s.requests24h}</span> req · {errPct > 0 ? <span className="text-red-500">{errPct}% err · </span> : null}
        {s.avgLatencyMs != null ? `${(s.avgLatencyMs / 1000).toFixed(1)}s avg` : 'no traffic yet'}
      </span>
    );
  }

  return (
    <div>
      <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
        Models
        {live && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-leaf/12 px-2.5 py-1 text-xs font-semibold text-leaf-deep dark:text-leaf-glow" title="Auto-refreshes every 20 s">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-leaf" /> Live
          </span>
        )}
      </h1>
      <p className="mt-1 mb-8 text-sm text-ink-soft dark:text-white/60">
        Models grouped by ability — Reliability / Speed / Intelligence are <span className="font-semibold">operator-entered benchmark scores (0–100)</span>;
        &ldquo;—&rdquo; means no verified data has been entered. The Avg score is the plain mean of the entered values. The On toggle controls user visibility.
      </p>

      <form onSubmit={submit} className="card mb-8 grid gap-4 p-6 sm:grid-cols-3">
        <div className="sm:col-span-3 flex items-center justify-between">
          <h2 className="text-sm font-bold uppercase tracking-wide text-ink-soft dark:text-white/50">{editingId ? 'Edit model' : 'Add model'}</h2>
          {editingId && (
            <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={resetForm}>Cancel edit</button>
          )}
        </div>
        <label className="text-sm font-medium">
          Provider
          <select className="input mt-1.5" value={form.providerId} onChange={(e) => setForm({ ...form, providerId: e.target.value })} required disabled={editingId !== null}>
            <option value="">Select…</option>
            {providers.map((p) => <option key={p.id} value={p.id}>{p.name}{p.keyConfigured ? '' : ' (no key)'}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">
          Slug (provider's model name)
          <input className="input mt-1.5" required value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="mistral-small-latest" disabled={editingId !== null} />
        </label>
        <label className="text-sm font-medium">
          Display name
          <input className="input mt-1.5" required value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} placeholder="Mistral Small" />
        </label>
        <label className="text-sm font-medium">
          Ability (capability)
          <select className="input mt-1.5" value={form.capability} onChange={(e) => setForm({ ...form, capability: e.target.value })}>
            <option value="chat">chat (streaming text)</option>
            <option value="image">image generation</option>
            <option value="video">video generation</option>
            <option value="agent">agent</option>
            <option value="embedding">embedding</option>
            <option value="tts">speech / tts</option>
          </select>
        </label>
        <label className="text-sm font-medium">
          Minimum tier
          <select className="input mt-1.5" value={form.tierRequired} onChange={(e) => setForm({ ...form, tierRequired: e.target.value })}>
            <option value="free">free</option>
            <option value="pro">pro</option>
            <option value="business">business</option>
          </select>
        </label>
        <label className="text-sm font-medium" title="Maximum completion tokens this model may generate per request">
          Max output tokens / request
          <input className="input mt-1.5" type="number" min="16" max="100000" value={form.maxOutputTokens} onChange={(e) => setForm({ ...form, maxOutputTokens: Number(e.target.value) })} />
        </label>
        <label className="text-sm font-medium" title="Total prompt + history window">
          Context window (tokens)
          <input className="input mt-1.5" type="number" min="16" max="10000000" value={form.contextWindow} onChange={(e) => setForm({ ...form, contextWindow: Number(e.target.value) })} />
        </label>
        <label className="text-sm font-medium">
          $/1K input tokens
          <input className="input mt-1.5" type="number" step="0.0001" min="0" value={form.costPer1kInput} onChange={(e) => setForm({ ...form, costPer1kInput: Number(e.target.value) })} />
        </label>
        <label className="text-sm font-medium">
          $/1K output tokens
          <input className="input mt-1.5" type="number" step="0.0001" min="0" value={form.costPer1kOutput} onChange={(e) => setForm({ ...form, costPer1kOutput: Number(e.target.value) })} />
        </label>
        <label className="text-sm font-medium" title="Flat token price per successful render (image/video). Empty = kind default (image 1000, video 8000).">
          Flat render cost (tokens)
          <input
            className="input mt-1.5"
            type="number"
            min="0"
            max="1000000"
            placeholder="auto"
            value={form.flatCostTokens ?? ''}
            onChange={(e) => setForm({ ...form, flatCostTokens: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </label>
        <label className="text-sm font-medium" title="Ordering in this list and the user-facing model picker">
          Display order
          <input className="input mt-1.5" type="number" min="0" value={form.displayOrder} onChange={(e) => setForm({ ...form, displayOrder: Number(e.target.value) })} />
        </label>
        <label className="text-sm font-medium" title="Reliability benchmark 0-100 (e.g. Artificial Analysis). Leave empty if unknown.">
          Reliability score (0–100)
          <input
            className="input mt-1.5"
            type="number" min="0" max="100" placeholder="— no data"
            value={form.reliabilityScore ?? ''}
            onChange={(e) => setForm({ ...form, reliabilityScore: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </label>
        <label className="text-sm font-medium" title="Speed benchmark 0-100. Leave empty if unknown.">
          Speed score (0–100)
          <input
            className="input mt-1.5"
            type="number" min="0" max="100" placeholder="— no data"
            value={form.speedScore ?? ''}
            onChange={(e) => setForm({ ...form, speedScore: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </label>
        <label className="text-sm font-medium" title="Intelligence benchmark 0-100. Leave empty if unknown.">
          Intelligence score (0–100)
          <input
            className="input mt-1.5"
            type="number" min="0" max="100" placeholder="— no data"
            value={form.intelligenceScore ?? ''}
            onChange={(e) => setForm({ ...form, intelligenceScore: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </label>
        <label className="flex items-center gap-2 self-end text-sm font-medium">
          <input type="checkbox" checked={form.adminEnabled} onChange={(e) => setForm({ ...form, adminEnabled: e.target.checked })} className="h-4 w-4" />
          Visible to users
        </label>
        <div className="sm:col-span-3">
          <button className="btn-primary px-6 py-2.5 text-sm" disabled={loading || !form.providerId}>{loading ? (editingId ? 'Saving…' : 'Creating…') : editingId ? 'Save changes' : 'Add model'}</button>
        </div>
      </form>

      {!models && <div className="skeleton h-40" />}
      {models?.length === 0 && <div className="card p-10 text-center text-sm text-ink-soft dark:text-white/60">No models registered yet.</div>}

      {groups.map((g) => {
        const open = !collapsed.has(g.key);
        const enabledCount = g.models.filter((m) => m.adminEnabled).length;
        return (
          <div key={g.key} className="card mb-4 overflow-hidden glass">
            <button
              type="button"
              onClick={() => toggleGroup(g.key)}
              className="flex w-full items-center gap-3 px-5 py-3.5 text-left transition-colors hover:bg-black/3 dark:hover:bg-white/5"
              aria-expanded={open}
            >
              <span className={`text-xs text-ink-soft transition-transform dark:text-white/50 ${open ? 'rotate-90' : ''}`}>▶</span>
              <span className="text-base">{g.icon}</span>
              <span className="font-semibold">{g.name}</span>
              <span className="rounded-full bg-leaf/12 px-2.5 py-0.5 text-xs font-semibold text-leaf-deep dark:text-leaf-glow">
                {g.models.length} model{g.models.length === 1 ? '' : 's'} · {enabledCount} on
              </span>
            </button>
            {open && (
              <div className="overflow-x-auto border-t border-black/5 dark:border-white/10">
                <table className="table-glass">
                  <thead>
                    <tr className="border-b border-black/5 text-xs uppercase tracking-wide text-ink-soft dark:border-white/10 dark:text-white/50">
                      <th className="px-4 py-3">#</th>
                      <th className="px-4 py-3">Model</th>
                      <th className="px-4 py-3" title="Operator-entered reliability benchmark (0–100)">Reliability</th>
                      <th className="px-4 py-3" title="Operator-entered speed benchmark (0–100)">Speed</th>
                      <th className="px-4 py-3" title="Operator-entered intelligence benchmark (0–100)">Intelligence</th>
                      <th className="px-4 py-3" title="Plain mean of the entered scores; — when none">Avg score</th>
                      <th className="px-4 py-3" title="Provider health · 24h requests · error rate · avg latency">Status &amp; load</th>
                      <th className="px-4 py-3">On</th>
                      <th className="px-4 py-3" />
                    </tr>
                  </thead>
                  <tbody>
                    {g.models.map((m, i) => (
                      <tr key={m.id} className="border-b border-black/5 last:border-0 dark:border-white/5">
                        <td className="px-4 py-3 font-mono text-xs text-ink-soft dark:text-white/40">{i + 1}</td>
                        <td className="px-4 py-3">
                          <div className="font-semibold">{m.displayName}</div>
                          <div className="font-mono text-xs text-ink-soft dark:text-white/40">{m.slug}</div>
                          <div className="mt-0.5 text-xs text-ink-soft dark:text-white/40">
                            {m.providerName ?? m.provider?.name} · {(m.contextWindow / 1024).toFixed(0)}K ctx · tier {m.tierRequired} · ${Number(m.costPer1kInput).toFixed(4)}/${Number(m.costPer1kOutput).toFixed(4)} per 1K{m.flatCostTokens != null ? ` · flat ${m.flatCostTokens}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3"><ScoreBar value={m.reliabilityScore} tone="reliability" /></td>
                        <td className="px-4 py-3"><ScoreBar value={m.speedScore} tone="speed" /></td>
                        <td className="px-4 py-3"><ScoreBar value={m.intelligenceScore} tone="intelligence" /></td>
                        <td className="px-4 py-3">{scoreCell(m)}</td>
                        <td className="px-4 py-3"><div className="flex flex-col gap-1">{healthPill(m)}{loadCell(m)}</div></td>
                        <td className="px-4 py-3"><ToggleSwitch on={m.adminEnabled} onClick={() => toggle(m)} label={`${m.adminEnabled ? 'Disable' : 'Enable'} ${m.displayName}`} /></td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button className="mr-3 text-xs text-leaf-deep hover:underline dark:text-leaf-glow" onClick={() => startEdit(m)}>Edit</button>
                          <button className="text-xs text-red-500 hover:underline" onClick={() => remove(m)}>Delete</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
      {models && groups.length === 0 && (
        <div className="card p-10 text-center text-sm text-ink-soft dark:text-white/60">No models match this view.</div>
      )}
    </div>
  );
}
