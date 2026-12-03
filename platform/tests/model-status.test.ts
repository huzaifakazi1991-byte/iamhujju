import { describe, expect, it } from 'vitest';
import { deriveModelStatus, emptyStats } from '@/lib/model-status';

const NOW = new Date('2026-12-03T12:00:00Z');

function provider(overrides: Partial<{ enabled: boolean; lastTestAt: Date | null; lastTestOk: boolean | null }> = {}) {
  return { enabled: true, lastTestAt: null, lastTestOk: null, ...overrides };
}

describe('deriveModelStatus', () => {
  it('reports offline when the provider is disabled', () => {
    const s = deriveModelStatus(provider({ enabled: false }), emptyStats(), NOW);
    expect(s.state).toBe('offline');
  });

  it('reports live from a fresh passing provider test even with no traffic', () => {
    const s = deriveModelStatus(
      provider({ lastTestAt: new Date('2026-12-03T10:00:00Z'), lastTestOk: true }),
      emptyStats(),
      NOW,
    );
    expect(s.state).toBe('live');
    expect(s.detail).toContain('2 hours ago');
  });

  it('reports degraded from a fresh failing provider test', () => {
    const s = deriveModelStatus(
      provider({ lastTestAt: new Date('2026-12-03T11:30:00Z'), lastTestOk: false }),
      emptyStats(),
      NOW,
    );
    expect(s.state).toBe('degraded');
  });

  it('ignores provider tests older than 7 days and falls back to traffic', () => {
    const s = deriveModelStatus(
      provider({ lastTestAt: new Date('2026-11-01T00:00:00Z'), lastTestOk: true }),
      { ...emptyStats(), requests24h: 50, errors24h: 1 },
      NOW,
    );
    expect(s.state).toBe('live');
    expect(s.detail).toContain('50 requests');
  });

  it('reports live from healthy 24h traffic when no test exists', () => {
    const s = deriveModelStatus(
      provider(),
      { requests24h: 200, tokens24h: 5000, errors24h: 4, avgLatencyMs: 900 },
      NOW,
    );
    expect(s.state).toBe('live');
    expect(s.detail).toContain('2% errors');
  });

  it('reports degraded at the 10% error-rate boundary', () => {
    const s = deriveModelStatus(provider(), { ...emptyStats(), requests24h: 100, errors24h: 10 }, NOW);
    expect(s.state).toBe('degraded');
    const justBelow = deriveModelStatus(provider(), { ...emptyStats(), requests24h: 100, errors24h: 9 }, NOW);
    expect(justBelow.state).toBe('live');
  });

  it('never invents a status without data — idle for enabled models with no test and no traffic', () => {
    const s = deriveModelStatus(provider(), emptyStats(), NOW);
    expect(s.state).toBe('idle');
    expect(s.detail).toContain('status unknown');
  });
});
