// Phase 0.4 — RenderJob state machine.
// Pure module: no DB, no provider calls. Every transition below is executed
// as a compare-and-set (CAS) UPDATE ... WHERE status IN (<allowed-from>) so a
// terminal state can never be re-entered and two workers can never both win.
import { createHash } from 'node:crypto';

export const RENDER_JOB_STATES = [
  'prepared',           // reservation + row persisted, provider not yet called
  'submitting',         // POST /run in flight
  'submission_unknown', // request may have been accepted; response unobserved
  'accepted',           // 2xx received, providerJobId persisted
  'running',            // provider reports IN_PROGRESS
  'completed',          // provider reports COMPLETED; media pipeline next
  'completed_late',     // provider COMPLETED after cancel_requested — policy pending (needs_review), never charged automatically
  'failed_provider',    // provider reports FAILED / CANCELLED / TIMED_OUT
  'cancel_requested',   // platform gave up (timeout); best-effort /cancel issued
  'needs_review',       // unresolved (submission_unknown past grace, late completion, media unrecoverable) — no auto-refund by age
  'settled',            // terminal: charged exactly once
  'released',           // terminal: reservation returned exactly once, nothing charged
] as const;

export type RenderJobStatus = (typeof RENDER_JOB_STATES)[number];

/** States from which a terminal transition (settled / released) is allowed. */
export const NON_TERMINAL_RENDER_STATES: readonly RenderJobStatus[] = [
  'prepared',
  'submitting',
  'submission_unknown',
  'accepted',
  'running',
  'completed',
  'failed_provider',
  'cancel_requested',
  'needs_review',
];

/** States a CAS settle may claim from. Settle requires persisted media. */
export const SETTLEABLE_RENDER_STATES: readonly RenderJobStatus[] = ['completed', 'cancel_requested', 'running', 'accepted'];

/** States from which the provider submission can still be resolved by polling. */
export const POLLABLE_RENDER_STATES: readonly RenderJobStatus[] = ['accepted', 'running', 'cancel_requested', 'completed'];

export const RENDER_TERMINAL_STATES: readonly RenderJobStatus[] = ['settled', 'released', 'completed_late'];

/** Provider statuses accepted from RunPod /status. */
export type ProviderJobStatus = 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'TIMED_OUT' | 'IN_QUEUE' | 'IN_PROGRESS';

/**
 * CAS guard list for a transition to `to`. Returns the allowed-from states, or
 * null when the transition is not part of the machine (callers must not issue it).
 */
export function casGuard(to: RenderJobStatus): readonly RenderJobStatus[] | null {
  switch (to) {
    case 'submitting':
      return ['prepared'];
    case 'accepted':
      return ['submitting', 'prepared'];
    case 'submission_unknown':
      return ['submitting', 'prepared'];
    case 'running':
      return ['accepted', 'submitting', 'submission_unknown'];
    case 'completed':
      return ['running', 'accepted'];
    case 'failed_provider':
      return ['running', 'accepted', 'cancel_requested'];
    case 'cancel_requested':
      return ['running', 'accepted', 'submitting', 'prepared'];
    case 'needs_review':
      return ['submitting', 'submission_unknown', 'prepared', 'cancel_requested', 'completed', 'failed_provider'];
    case 'settled':
      return SETTLEABLE_RENDER_STATES;
    case 'released':
      return NON_TERMINAL_RENDER_STATES;
    default:
      return null; // completed_late and terminal states have no outgoing CAS
  }
}

/**
 * Deterministic reservation amount for a flat-fee render: the FULL maximum
 * customer charge is exactly prompt estimate + flat fee. No extra margin is
 * added — a user whose balance covers the known charge must not be rejected
 * (defect F), and settlement charges prompt + flat fee, so the reservation
 * bounds the charge exactly.
 */
export function renderReservationAmount(promptTokens: number, flatFee: number): number {
  return Math.max(0, promptTokens) + Math.max(0, flatFee);
}

/**
 * Canonical request fingerprint for render idempotency (§4): binds an optional
 * clientRequestId to (userId, modelSlug, prompt, kind) so a repeated identical
 * request can be recognised and a key reuse with a different payload rejected.
 */
export function requestFingerprintOf(parts: {
  userId: string;
  modelSlug: string;
  prompt: string;
  kind: string;
}): string {
  const canonical = [parts.userId, parts.modelSlug, parts.kind, parts.prompt].join('\u0000');
  // FIPS-compatible SHA-256 in every supported Node runtime.
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Financial arithmetic for a fully-reserved render.
 * R is reserved atomically before submission; the charge is CLAMPED to R so
 * available can never go negative and no tokens beyond the reservation are
 * ever charged silently (overage is flagged, never billed — owner policy
 * pending). Returns { charge, release } where charge is billed and release is
 * returned to available.
 */
export function settlementArithmetic(
  reservationAmount: number,
  actualTokens: number,
): { charge: number; release: number; clamped: boolean } {
  const charge = Math.max(0, Math.min(actualTokens, reservationAmount));
  const release = reservationAmount - charge;
  return { charge, release, clamped: actualTokens > reservationAmount };
}

/**
 * Public REST status vocabulary for media jobs (GET /api/v1/media/jobs/{id}).
 * Maps the internal RenderJob state machine to four customer-facing states.
 * Pure and total: every RenderJobStatus maps to exactly one public state.
 */
export type PublicMediaJobStatus = 'queued' | 'reconciling' | 'running' | 'completed' | 'failed';

export function mapRenderJobStatus(
  status: RenderJobStatus,
  resultUrl: string | null,
  errorReason: string | null,
): { status: PublicMediaJobStatus; resultUrl: string | null; error: string | null } {
  switch (status) {
    case 'prepared':
    case 'submitting':
      return { status: 'queued', resultUrl: null, error: null };
    case 'submission_unknown':
    case 'needs_review':
      return { status: 'reconciling', resultUrl: null, error: null };
    case 'accepted':
    case 'running':
      return { status: 'running', resultUrl: null, error: null };
    case 'completed':
    case 'settled':
      return { status: 'completed', resultUrl, error: null };
    case 'completed_late':
      // Provider finished after the platform gave up; delivery/charging policy
      // is pending — the media exists upstream but is not yet delivered.
      return { status: 'reconciling', resultUrl: null, error: null };
    case 'failed_provider':
    case 'cancel_requested':
    case 'released':
      return { status: 'failed', resultUrl: null, error: errorReason ?? 'The render did not complete.' };
    default: {
      const exhaustive: never = status;
      return { status: 'reconciling', resultUrl: null, error: String(exhaustive) };
    }
  }
}

/**
 * Extract "bucket/object-path" from a Supabase storage public URL so the
 * durable storage location is persisted alongside the job. Returns null for
 * non-Supabase URLs (they are still persisted as resultUrl verbatim).
 */
export function parseStorageKey(url: string): string | null {
  const m = url.match(/^https:\/\/[^/]+\.supabase\.co\/storage\/v1\/object\/(?:public\/)?(.+)$/i);
  return m ? decodeURIComponent(m[1]) : null;
}
