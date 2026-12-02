import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Regression: the Phase 0.4 unique index TokenLedger(userId, reason, referenceId)
 * turned the admin grant route's referenceId choice (previously the ADMIN's own
 * user id) into a hard P2002 on the SECOND admin grant/reduce for the same
 * user. Every admin action must now receive its own unique ledger key.
 */

const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  tokenBalance: { findUnique: vi.fn() },
  adminAction: { create: vi.fn() },
}));

const apiMock = vi.hoisted(() => ({
  requireAdmin: vi.fn(async () => ({ id: 'admin_1', role: 'ADMIN', emailVerified: true })),
  readJson: vi.fn(),
  ok: vi.fn((data: unknown) => Response.json({ ok: true, ...(data as object) })),
  fail: vi.fn((status: number, error: string) => Response.json({ error }, { status })),
  handleError: vi.fn((err: unknown) => Response.json({ error: String(err) }, { status: 500 })),
}));

const creditTokens = vi.hoisted(() => vi.fn());

vi.mock('@/lib/db', () => ({ prisma: prismaMock }));
vi.mock('@/lib/api', () => apiMock);
vi.mock('@/lib/gateway/run', () => ({ creditTokens }));

let nextBody: Record<string, unknown>;

async function post() {
  apiMock.readJson.mockImplementationOnce(async () => nextBody);
  const { POST } = await import('../src/app/api/admin/grant/route');
  return POST(new Request('http://localhost/api/admin/grant', { method: 'POST' }));
}

beforeEach(() => {
  for (const fn of [prismaMock.user.findUnique, prismaMock.tokenBalance.findUnique, prismaMock.adminAction.create, creditTokens, apiMock.requireAdmin, apiMock.readJson, apiMock.ok, apiMock.fail, apiMock.handleError]) {
    fn.mockReset();
  }
  prismaMock.user.findUnique.mockResolvedValue({ id: 'user_1' });
  prismaMock.tokenBalance.findUnique.mockResolvedValue({ userId: 'user_1', available: 100n });
  prismaMock.adminAction.create.mockResolvedValue({});
  creditTokens.mockImplementation(async (_userId: string, delta: number) => ({ available: BigInt(100 + delta) }));
});

describe('POST /api/admin/grant — unique ledger referenceId per action', () => {
  it('two grants to the same user by the same admin use DIFFERENT referenceIds', async () => {
    nextBody = { userId: 'user_1', amount: 500 };
    await post();
    nextBody = { userId: 'user_1', amount: 250 };
    await post();

    expect(creditTokens).toHaveBeenCalledTimes(2);
    const [first, second] = creditTokens.mock.calls;
    const refA = first[3] as string;
    const refB = second[3] as string;

    expect(refA).not.toBe(refB);
    expect(refA).toMatch(/^adm:admin_1:/);
    expect(refB).toMatch(/^adm:admin_1:/);
    expect(refA).not.toBe('admin_1');

    const auditA = prismaMock.adminAction.create.mock.calls[0][0].data;
    expect(auditA.details.eventId).toBeTypeOf('string');
    expect(refA).toContain(auditA.details.eventId);
  });

  it('a reduce action is also keyed uniquely (reason reduce_tokens)', async () => {
    nextBody = { userId: 'user_1', amount: -30 };
    await post();

    expect(creditTokens).toHaveBeenCalledWith('user_1', -30, 'reduce_tokens', expect.stringMatching(/^adm:admin_1:/));
  });

  it('reduce is clamped so the balance never goes below zero', async () => {
    nextBody = { userId: 'user_1', amount: -500 };
    await post();

    expect(creditTokens).toHaveBeenCalledWith('user_1', -100, 'reduce_tokens', expect.any(String));
  });

  it('a zero-delta action writes no ledger row', async () => {
    nextBody = { userId: 'user_1', amount: 0 };
    await post();

    expect(creditTokens).not.toHaveBeenCalled();
    expect(prismaMock.adminAction.create).not.toHaveBeenCalled();
  });
});
