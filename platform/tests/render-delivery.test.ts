import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * §3 — durable media delivery: message repair must preserve the ORIGINAL
 * render note (never pass null) so a recovered delivery carries the same
 * provenance text as a live delivery.
 */

const db = {
  message: { update: vi.fn().mockResolvedValue({}) },
  renderJob: { update: vi.fn().mockResolvedValue({}) },
};

vi.mock('@/lib/db', () => ({ prisma: db }));
vi.mock('@/lib/gateway/run', () => ({
  settle: vi.fn(),
  releaseRenderReservation: vi.fn(),
}));
vi.mock('@/lib/crypto', () => ({ decryptSecret: vi.fn(() => null) }));

describe('render-recovery deliverMessage — note preservation', () => {
  beforeEach(() => {
    db.message.update.mockClear();
    db.renderJob.update.mockClear();
  });

  it('repaired delivery includes the persisted note', async () => {
    const { deliverMessage } = await import('../src/lib/gateway/render-recovery');

    const ok = await deliverMessage({
      id: 'rj_1',
      messageId: 'msg_1',
      capability: 'video',
      resultUrl: 'https://abc.supabase.co/storage/v1/object/public/renders/2026/x.mp4',
      note: 'Rendered on RunPod serverless.',
    });

    expect(ok).toBe(true);
    const content = db.message.update.mock.calls[0][0].data.content as string;
    expect(content).toContain('[[video:https://abc.supabase.co/storage/v1/object/public/renders/2026/x.mp4]]');
    expect(content).toContain('Rendered on RunPod serverless.');
    expect(db.renderJob.update).toHaveBeenCalledWith({ where: { id: 'rj_1' }, data: { messageDelivered: true } });
  });

  it('repaired delivery with no note omits the note block (no "null" text)', async () => {
    const { deliverMessage } = await import('../src/lib/gateway/render-recovery');

    await deliverMessage({
      id: 'rj_2',
      messageId: 'msg_2',
      capability: 'image',
      resultUrl: 'https://abc.supabase.co/storage/v1/object/public/renders/2026/y.png',
      note: null,
    });

    const content = db.message.update.mock.calls[0][0].data.content as string;
    expect(content).not.toContain('null');
    expect(content).toContain('[[image:https://abc.supabase.co/storage/v1/object/public/renders/2026/y.png]]');
  });

  it('a job without a durable URL is not delivered', async () => {
    const { deliverMessage } = await import('../src/lib/gateway/render-recovery');

    const ok = await deliverMessage({
      id: 'rj_3', messageId: 'msg_3', capability: 'image', resultUrl: null, note: 'x',
    });

    expect(ok).toBe(false);
    expect(db.message.update).not.toHaveBeenCalled();
  });
});
