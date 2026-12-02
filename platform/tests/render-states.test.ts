import { describe, expect, it } from 'vitest';
import {
  casGuard,
  parseStorageKey,
  settlementArithmetic,
  RENDER_TERMINAL_STATES,
  NON_TERMINAL_RENDER_STATES,
  SETTLEABLE_RENDER_STATES,
} from '../src/lib/gateway/render-states';

describe('settlementArithmetic (full-reservation accounting)', () => {
  const R = 20 + 128 + 8_000; // video: prompt + buffer + flat fee

  it('charges the exact actual when within the reservation', () => {
    expect(settlementArithmetic(R, 20 + 8_000)).toEqual({ charge: 8_020, release: 128, clamped: false });
  });

  it('returns the FULL reservation on failure (charge 0)', () => {
    expect(settlementArithmetic(R, 0)).toEqual({ charge: 0, release: R, clamped: false });
  });

  it('clamps the charge to the reservation — negative available is impossible', () => {
    const r = settlementArithmetic(R, R + 500);
    expect(r.charge).toBe(R);
    expect(r.release).toBe(0);
    expect(r.clamped).toBe(true);
  });

  it('never produces a negative release or charge', () => {
    for (const actual of [0, 1, 128, 1000, 8020, 8148, 100000]) {
      const r = settlementArithmetic(R, actual);
      expect(r.charge).toBeGreaterThanOrEqual(0);
      expect(r.release).toBeGreaterThanOrEqual(0);
      expect(r.charge + r.release).toBe(R);
    }
  });

  it('image reservation bounds the flat fee exactly', () => {
    const r = settlementArithmetic(20 + 128 + 1_000, 1_020);
    expect(r).toEqual({ charge: 1_020, release: 128, clamped: false });
  });
});

describe('render state machine CAS guards', () => {
  it('terminal states are never claimable sources of any CAS transition', () => {
    for (const t of RENDER_TERMINAL_STATES) {
      expect(SETTLEABLE_RENDER_STATES).not.toContain(t);
      expect(NON_TERMINAL_RENDER_STATES).not.toContain(t);
    }
    expect(casGuard('completed_late')).toBeNull(); // never a CAS target: set directly, never transitioned out of
  });

  it('settle cannot claim from released / failed_provider / needs_review / submission_unknown', () => {
    for (const s of ['released', 'failed_provider', 'needs_review', 'submission_unknown', 'settled', 'completed_late'] as const) {
      expect(SETTLEABLE_RENDER_STATES).not.toContain(s);
    }
  });

  it('release can claim from every non-terminal state — and only those', () => {
    const guard = casGuard('released');
    expect(guard).toEqual(NON_TERMINAL_RENDER_STATES);
    for (const t of RENDER_TERMINAL_STATES) expect(guard).not.toContain(t);
  });

  it('submission_unknown and accepted both come only from submitting/prepared', () => {
    expect(casGuard('submission_unknown')).toEqual(['submitting', 'prepared']);
    expect(casGuard('accepted')).toEqual(['submitting', 'prepared']);
  });

  it('no state allows a second submission (submitting only from prepared)', () => {
    expect(casGuard('submitting')).toEqual(['prepared']);
  });
});

describe('parseStorageKey (durable storage location)', () => {
  it('extracts bucket/path from a Supabase public URL', () => {
    expect(parseStorageKey('https://abcxyz.supabase.co/storage/v1/object/public/iamhujju-outputs/u1/ur_1.png'))
      .toBe('iamhujju-outputs/u1/ur_1.png');
  });

  it('returns null for non-Supabase URLs (still persisted verbatim as resultUrl)', () => {
    expect(parseStorageKey('https://api.runpod.ai/v2/x/output.png')).toBeNull();
  });
});
