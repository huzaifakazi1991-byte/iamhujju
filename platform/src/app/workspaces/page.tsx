'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Nav } from '@/components/nav';
import { useToast } from '@/components/toast';
import { api } from '@/lib/client';

type Workspace = { id: string; name: string; instructions: string | null; conversations: number; updatedAt: string };
type Memory = { id: string; content: string; pinned: boolean; updatedAt: string };

export default function WorkspacesPage() {
  const { toast } = useToast();
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [memories, setMemories] = useState<Memory[] | null>(null);
  const [newName, setNewName] = useState('');
  const [newInstructions, setNewInstructions] = useState('');
  const [newMemory, setNewMemory] = useState('');
  const [busy, setBusy] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editInstructions, setEditInstructions] = useState('');

  const load = () => {
    api<{ workspaces: Workspace[] }>('/api/workspaces').then((d) => setWorkspaces(d.workspaces)).catch(() => undefined);
    api<{ memories: Memory[] }>('/api/memory').then((d) => setMemories(d.memories)).catch(() => undefined);
  };
  useEffect(load, []);

  async function createWorkspace(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    try {
      await api('/api/workspaces', { method: 'POST', body: JSON.stringify({ name: newName.trim(), instructions: newInstructions.trim() || null }) });
      toast('Workspace created — attach chats to it from the playground sidebar.', 'success');
      setNewName(''); setNewInstructions('');
      load();
    } catch (err) { toast(err instanceof Error ? err.message : 'Create failed', 'error'); } finally { setBusy(false); }
  }

  async function saveInstructions(id: string) {
    setBusy(true);
    try {
      await api(`/api/workspaces/${id}`, { method: 'PATCH', body: JSON.stringify({ instructions: editInstructions }) });
      toast('Context saved — every chat in this workspace now carries it.', 'success');
      setEditId(null);
      load();
    } catch (err) { toast(err instanceof Error ? err.message : 'Save failed', 'error'); } finally { setBusy(false); }
  }

  async function removeWorkspace(id: string, name: string) {
    if (!confirm(`Delete workspace "${name}"? Chats are kept — they just lose this context.`)) return;
    await api(`/api/workspaces/${id}`, { method: 'DELETE' }).catch(() => undefined);
    load();
  }

  async function addMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!newMemory.trim()) return;
    setBusy(true);
    try {
      await api('/api/memory', { method: 'POST', body: JSON.stringify({ content: newMemory.trim() }) });
      setNewMemory('');
      load();
    } catch (err) { toast(err instanceof Error ? err.message : 'Could not save memory', 'error'); } finally { setBusy(false); }
  }

  async function togglePin(m: Memory) {
    await api(`/api/memory/${m.id}`, { method: 'PATCH', body: JSON.stringify({ pinned: !m.pinned }) }).catch(() => undefined);
    load();
  }

  async function removeMemory(id: string) {
    await api(`/api/memory/${id}`, { method: 'DELETE' }).catch(() => undefined);
    load();
  }

  return (
    <div className="min-h-screen">
      <Nav />
      <main className="hero-glow mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <h1 className="text-3xl font-bold tracking-tight">🧠 Memory &amp; workspaces</h1>
        <p className="mt-1 mb-8 text-sm text-ink-soft dark:text-white/60">
          Give the AI persistent context: <strong>workspaces</strong> carry project instructions into every attached chat; <strong>memories</strong> carry personal facts into <em>all</em> your chats.
        </p>

        <section className="card mb-8 p-8">
          <h2 className="text-lg font-bold">📁 Workspaces</h2>
          <p className="mt-0.5 text-xs text-ink-soft dark:text-white/55">One project = one workspace. Its instructions are injected into every chat you attach to it (billed tokens apply).</p>

          <form onSubmit={createWorkspace} className="mt-4 flex flex-col gap-3">
            <input className="input" placeholder="Workspace name — e.g. Client SEO project" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} required />
            <textarea className="input min-h-24" placeholder="Persistent instructions — e.g. “I am building a Next.js app called X. Always answer with TypeScript code and keep answers concise.”" value={newInstructions} onChange={(e) => setNewInstructions(e.target.value)} maxLength={4000} />
            <div><button className="btn-primary px-5 py-2 text-sm" disabled={busy || !newName.trim()}>Create workspace</button></div>
          </form>

          <div className="mt-5 space-y-3">
            {workspaces?.length === 0 && <p className="text-sm text-ink-soft dark:text-white/55">No workspaces yet. Create one above, then attach chats from the playground sidebar.</p>}
            {workspaces?.map((w) => (
              <div key={w.id} className="glass-soft rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold">{w.name}</p>
                    <p className="text-xs text-ink-soft dark:text-white/50">{w.conversations} chat{w.conversations === 1 ? '' : 's'} attached · updated {new Date(w.updatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</p>
                  </div>
                  <div className="flex gap-2">
                    <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => { setEditId(editId === w.id ? null : w.id); setEditInstructions(w.instructions ?? ''); }}>{editId === w.id ? 'Close' : 'Edit context'}</button>
                    <button className="px-3 py-1.5 text-xs text-red-500 hover:underline" onClick={() => removeWorkspace(w.id, w.name)}>Delete</button>
                  </div>
                </div>
                {w.instructions && editId !== w.id && <p className="mt-2 whitespace-pre-wrap text-xs text-ink-soft dark:text-white/60">{w.instructions}</p>}
                {editId === w.id && (
                  <div className="mt-3">
                    <textarea className="input min-h-24" value={editInstructions} onChange={(e) => setEditInstructions(e.target.value)} maxLength={4000} placeholder="Persistent instructions injected into every chat in this workspace…" />
                    <div className="mt-2 flex gap-2">
                      <button className="btn-primary px-4 py-1.5 text-xs" disabled={busy} onClick={() => saveInstructions(w.id)}>Save context</button>
                      <button className="btn-ghost px-4 py-1.5 text-xs" onClick={() => setEditId(null)}>Cancel</button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="card p-8">
          <h2 className="text-lg font-bold">💡 Things the AI should always remember</h2>
          <p className="mt-0.5 text-xs text-ink-soft dark:text-white/55">Up to 50 facts, injected into every chat on every plan. Pinned memories are always included first.</p>

          <form onSubmit={addMemory} className="mt-4 flex gap-2">
            <input className="input flex-1" placeholder="e.g. I run a bakery in Pune and reply to customers in Marathi" value={newMemory} onChange={(e) => setNewMemory(e.target.value)} maxLength={500} required />
            <button className="btn-primary px-4 py-2 text-sm" disabled={busy || !newMemory.trim()}>Remember</button>
          </form>

          <ul className="mt-5 space-y-2">
            {memories?.length === 0 && <p className="text-sm text-ink-soft dark:text-white/55">Nothing remembered yet.</p>}
            {memories?.map((m) => (
              <li key={m.id} className="flex items-start justify-between gap-3 rounded-xl border border-black/8 px-4 py-2.5 text-sm dark:border-white/10">
                <span className="min-w-0 break-words">{m.pinned ? '📌 ' : ''}{m.content}</span>
                <span className="flex shrink-0 gap-2">
                  <button className="text-xs text-ink-soft hover:text-leaf-deep dark:text-white/50 dark:hover:text-leaf" onClick={() => togglePin(m)}>{m.pinned ? 'Unpin' : 'Pin'}</button>
                  <button className="text-xs text-red-500 hover:underline" onClick={() => removeMemory(m.id)}>Delete</button>
                </span>
              </li>
            ))}
          </ul>
        </section>

        <p className="mt-6 text-center text-xs text-ink-soft dark:text-white/50">
          <Link href="/playground" className="font-medium text-leaf-deep hover:underline dark:text-leaf">Open the playground →</Link> to use a workspace in chat.
        </p>
      </main>
    </div>
  );
}
