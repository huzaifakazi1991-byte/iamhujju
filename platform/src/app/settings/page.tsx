'use client';

import { useEffect, useState } from 'react';
import { Nav } from '@/components/nav';
import { useToast } from '@/components/toast';
import { api } from '@/lib/client';

type Me = { user: { id: string; email: string; name: string | null; role: string; emailVerified: string | boolean | null; hasPassword?: boolean } | null };

type SessionRow = { id: string; createdAt: string; expiresAt: string; current: boolean };

type WhatsAppState = {
  configured: boolean;
  businessNumber: string;
  verified: boolean;
  phone: string | null;
  verifiedAt: string | null;
  notify: boolean;
  pending: { phone: string; expiresAt: string } | null;
};

type AccountState = { whatsapp?: WhatsAppState; profile?: { name: string | null; memberSince: string } };

type WaPending = { code: string; link: string; expiresAt: string; businessNumber: string };

export default function SettingsPage() {
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<string | null>(null);
  const [hasPassword, setHasPassword] = useState(true);
  const [memberSince, setMemberSince] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [sessionsBusy, setSessionsBusy] = useState(false);
  const [wa, setWa] = useState<WhatsAppState | null>(null);
  const [waPhone, setWaPhone] = useState('');
  const [waBusy, setWaBusy] = useState(false);
  const [waPending, setWaPending] = useState<WaPending | null>(null);

  const loadAccount = () =>
    api<AccountState>('/api/account')
      .then((d) => {
        if (d.profile?.name) setName(d.profile.name);
        if (d.profile?.memberSince) setMemberSince(d.profile.memberSince);
        if (d.whatsapp) setWa(d.whatsapp);
      })
      .catch(() => undefined);

  useEffect(() => {
    api<Me>('/api/auth/me')
      .then((d) => {
        if (d.user) {
          setName(d.user.name ?? '');
          setEmail(d.user.email);
          setRole(d.user.role);
          setHasPassword(d.user.hasPassword !== false);
        }
      })
      .catch(() => undefined)
      .finally(() => setLoaded(true));
    void loadAccount();
  }, []);

  const loadSessions = () =>
    api<{ sessions: SessionRow[] }>('/api/account/sessions')
      .then((d) => setSessions(d.sessions))
      .catch(() => setSessions(null));

  useEffect(() => { void loadSessions(); }, []);

  // While a verification is pending, poll until the webhook confirms it.
  useEffect(() => {
    if (!wa || wa.verified || !wa.pending) return;
    const t = window.setInterval(() => { void loadAccount(); }, 4000);
    return () => window.clearInterval(t);
  }, [wa]);

  useEffect(() => {
    if (wa?.verified && waPending) { setWaPending(null); toast('WhatsApp connected ✅', 'success'); }
  }, [wa?.verified]); // eslint-disable-line react-hooks/exhaustive-deps

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    if (pwNew !== pwConfirm) { toast('New passwords do not match.', 'error'); return; }
    setPwBusy(true);
    try {
      await api('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: pwCurrent, newPassword: pwNew }) });
      toast('Password changed. Please sign in again.', 'success');
      setTimeout(() => { window.location.href = '/login'; }, 1200);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not change password', 'error');
    } finally { setPwBusy(false); }
  }

  async function signOutOthers() {
    if (!confirm('Sign out all other devices? This device stays signed in.')) return;
    setSessionsBusy(true);
    try {
      const d = await api<{ revoked: number }>('/api/account/sessions', { method: 'DELETE' });
      toast(d.revoked > 0 ? `Signed out ${d.revoked} other session${d.revoked === 1 ? '' : 's'}.` : 'No other active sessions.', 'success');
      await loadSessions();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed', 'error');
    } finally { setSessionsBusy(false); }
  }

  async function patchAccount(payload: Record<string, unknown>) {
    const res = await fetch('/api/account', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) throw new Error(data.error ?? 'Update failed');
  }

  async function startWhatsAppVerify(e: React.FormEvent) {
    e.preventDefault();
    setWaBusy(true);
    try {
      const res = await fetch('/api/account', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ whatsappPhone: waPhone }) });
      const data = (await res.json()) as { error?: string; whatsappPending?: WaPending };
      if (!res.ok) throw new Error(data.error ?? 'Could not start verification');
      if (data.whatsappPending) {
        setWaPending(data.whatsappPending);
        void loadAccount(); // refresh pending state from server
      }
      toast('Code ready — send it from your WhatsApp.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not start verification', 'error');
    } finally { setWaBusy(false); }
  }

  return (
    <div className="min-h-screen">
      <Nav />
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
        <p className="mt-1 mb-8 text-sm text-ink-soft dark:text-white/60">Your account profile.</p>

        <div className="glass mb-6 flex items-center justify-between rounded-2xl px-6 py-4 text-sm">
          <span className="text-ink-soft dark:text-white/60">🎨 Appearance</span>
          <span className="text-xs text-ink-soft dark:text-white/50">Use the 🌙 / ☀️ toggle in the top bar — preference is remembered.</span>
        </div>

        {/* ── WhatsApp notifications ── */}
        <div className="glass card mb-6 p-8">
          <h2 className="text-lg font-bold">💬 WhatsApp notifications</h2>
          <p className="mt-0.5 text-xs text-ink-soft dark:text-white/55">Get every message from the team delivered to your WhatsApp too.</p>

          {wa && !wa.configured && (
            <p className="mt-4 rounded-xl bg-amber/15 px-4 py-3 text-xs text-forest dark:text-cream">
              WhatsApp delivery isn&apos;t connected yet — the admin still needs to set it up. In-app messages always work.
            </p>
          )}

          {wa?.configured && wa.verified && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-xl bg-leaf/10 px-4 py-3">
              <div className="text-sm">
                <p className="font-semibold">✅ Connected — {wa.phone}</p>
                <p className="text-xs text-ink-soft dark:text-white/55">You receive team messages on WhatsApp{wa.notify ? '' : ' · notifications paused'}.</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  className="btn-ghost px-4 py-2 text-xs"
                  disabled={waBusy}
                  onClick={async () => { setWaBusy(true); try { await patchAccount({ whatsappNotify: !wa.notify }); await loadAccount(); } catch (err) { toast(err instanceof Error ? err.message : 'Failed', 'error'); } finally { setWaBusy(false); } }}
                >
                  {wa.notify ? '🔕 Pause' : '🔔 Resume'}
                </button>
                <button
                  className="btn-ghost px-4 py-2 text-xs text-red-600 dark:text-red-400"
                  disabled={waBusy}
                  onClick={async () => { setWaBusy(true); try { await patchAccount({ whatsappDisconnect: true }); await loadAccount(); toast('WhatsApp disconnected.', 'success'); } catch (err) { toast(err instanceof Error ? err.message : 'Failed', 'error'); } finally { setWaBusy(false); } }}
                >
                  Disconnect
                </button>
              </div>
            </div>
          )}

          {wa?.configured && !wa.verified && (wa.pending || waPending) && (
            <div className="mt-4 rounded-xl border border-leaf/40 bg-leaf/10 px-4 py-4 text-sm">
              <p className="font-semibold">1 · Send this code from your WhatsApp</p>
              <p className="mt-1 text-xs text-ink-soft dark:text-white/60">
                To <strong>{waPending?.businessNumber}</strong> — expires in 10 minutes.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <code className="rounded-lg bg-forest px-4 py-2 font-mono text-lg font-bold tracking-[0.3em] text-cream">HJ {waPending?.code}</code>
                <a className="btn-primary px-5 py-2.5 text-xs" href={waPending?.link} target="_blank" rel="noreferrer">📲 Open WhatsApp</a>
              </div>
              <p className="mt-3 text-xs text-ink-soft dark:text-white/55">2 · Tap “Open WhatsApp” (the code is pre-filled) → hit send. This page checks automatically.</p>
            </div>
          )}

          {wa?.configured && !wa.verified && !(wa.pending || waPending) && (
            <form onSubmit={startWhatsAppVerify} className="mt-4 flex flex-wrap items-end gap-3">
              <label className="block min-w-56 flex-1 text-sm font-medium">
                Your WhatsApp number
                <input
                  className="input mt-1.5"
                  value={waPhone}
                  onChange={(e) => setWaPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  inputMode="tel"
                  maxLength={20}
                />
              </label>
              <button className="btn-primary px-6 py-2.5 text-sm" disabled={waBusy || waPhone.trim().length < 8}>
                {waBusy ? 'Creating code…' : 'Connect WhatsApp →'}
              </button>
            </form>
          )}
        </div>

        {!loaded && <div className="skeleton h-64" />}
        {loaded && role === 'ADMIN' && (
          <div className="glass card mb-6 flex flex-wrap items-center justify-between gap-3 p-5 text-sm">
            <span>🛡️ You are signed in as an <strong>admin</strong> — platform controls (providers, models, plans, GPU cost) live in the admin area.</span>
            <a className="btn-ghost px-4 py-1.5 text-xs" href="/admin">Open admin →</a>
          </div>
        )}
        {loaded && (
          <div className="glass card mb-6 p-8">
            <h2 className="text-lg font-bold">👤 Account</h2>
            <div className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
              <div><p className="text-xs text-ink-soft dark:text-white/55">Email</p><p className="mt-0.5 font-medium break-all">{email}</p></div>
              <div><p className="text-xs text-ink-soft dark:text-white/55">Display name</p><p className="mt-0.5 font-medium">{name || <span className="text-ink-soft dark:text-white/50">not set</span>}</p></div>
              <div><p className="text-xs text-ink-soft dark:text-white/55">Member since</p><p className="mt-0.5 font-medium">{memberSince ? new Date(memberSince).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</p></div>
              <div><p className="text-xs text-ink-soft dark:text-white/55">Login method</p><p className="mt-0.5 font-medium">{hasPassword ? 'Email & password' : 'Google sign-in'}</p></div>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <a className="btn-ghost px-4 py-2 text-xs" href="/profile">Edit profile, photo & bio →</a>
              <a className="btn-ghost px-4 py-2 text-xs" href="/billing">Plans & billing →</a>
            </div>
          </div>
        )}

        {loaded && (
          <form onSubmit={changePassword} className="glass card mb-6 p-8">
            <h2 className="text-lg font-bold">🔒 Change password</h2>
            <p className="mt-0.5 text-xs text-ink-soft dark:text-white/55">
              {hasPassword
                ? 'Use at least 8 characters. You will be signed out on all devices after changing.'
                : 'Your account uses Google sign-in — set a password to also sign in with email.'}
            </p>
            {hasPassword && (
              <label className="mt-4 block text-sm font-medium">
                Current password
                <input className="input mt-1.5" type="password" value={pwCurrent} onChange={(e) => setPwCurrent(e.target.value)} autoComplete="current-password" required />
              </label>
            )}
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium">
                {hasPassword ? 'New password' : 'Password'}
                <input className="input mt-1.5" type="password" value={pwNew} onChange={(e) => setPwNew(e.target.value)} autoComplete="new-password" minLength={8} required />
              </label>
              <label className="block text-sm font-medium">
                Confirm new password
                <input className="input mt-1.5" type="password" value={pwConfirm} onChange={(e) => setPwConfirm(e.target.value)} autoComplete="new-password" minLength={8} required />
              </label>
            </div>
            <div className="mt-5">
              <button className="btn-primary px-6 py-2.5 text-sm" disabled={pwBusy || (hasPassword && !pwCurrent)}>{pwBusy ? 'Changing…' : 'Change password'}</button>
            </div>
          </form>
        )}

        {loaded && (
          <div className="glass card mb-6 p-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold">💻 Active sessions</h2>
                <p className="mt-0.5 text-xs text-ink-soft dark:text-white/55">Devices signed in to your account. Sessions expire automatically after 30 days.</p>
              </div>
              <button className="btn-ghost px-4 py-2 text-xs text-red-600 dark:text-red-400" disabled={sessionsBusy || !sessions || sessions.filter((s) => !s.current).length === 0} onClick={signOutOthers}>
                Sign out other devices
              </button>
            </div>
            {!sessions && <div className="skeleton mt-4 h-16" />}
            {sessions && sessions.length === 0 && <p className="mt-4 text-sm text-ink-soft dark:text-white/55">No active sessions — sign in again.</p>}
            {sessions && sessions.length > 0 && (
              <ul className="mt-4 divide-y divide-black/5 dark:divide-white/10">
                {sessions.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <span>
                      {s.current ? <strong>This device</strong> : <span className="text-ink-soft dark:text-white/65">Other device</span>}
                      <span className="ml-2 text-xs text-ink-soft dark:text-white/45">signed in {new Date(s.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · expires {new Date(s.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                    </span>
                    {s.current && <span className="rounded-full bg-leaf/15 px-2 py-0.5 text-[11px] font-medium text-leaf-deep dark:text-leaf">active</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
