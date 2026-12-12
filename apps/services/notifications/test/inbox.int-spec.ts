import { UuidV7Generator } from '../src/common/id-generator.js';
import { PrismaInbox } from '../src/inbox/prisma-inbox.js';
import { createPrisma } from './prisma.js';

describe('PrismaInbox', () => {
  const prisma = createPrisma();
  const inbox = new PrismaInbox(prisma);
  const ids = new UuidV7Generator();
  const at = new Date('2026-12-05T10:00:00.000Z');

  afterAll(() => prisma.$disconnect());

  const event = () => ({
    eventId: ids.next(),
    type: 'quest.attempt.finished.v1',
  });

  it('runs the handler once and skips a redelivered event', async () => {
    const e = event();
    const handle = vi.fn().mockResolvedValue(undefined);

    await expect(inbox.processOnce(e, at, handle)).resolves.toBe(true);
    await expect(inbox.processOnce(e, at, handle)).resolves.toBe(false);

    expect(handle).toHaveBeenCalledTimes(1);
    await expect(
      prisma.inboxEvent.findUnique({ where: { eventId: e.eventId } }),
    ).resolves.toEqual({ eventId: e.eventId, type: e.type, processedAt: at });
  });

  it('does not record the event when the handler fails, so it can be retried', async () => {
    const e = event();

    await expect(
      inbox.processOnce(e, at, () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    await expect(
      prisma.inboxEvent.count({ where: { eventId: e.eventId } }),
    ).resolves.toBe(0);

    await expect(inbox.processOnce(e, at, async () => {})).resolves.toBe(true);
  });

  it('runs the handler once when the same event is delivered concurrently', async () => {
    const e = event();
    const handle = vi.fn().mockResolvedValue(undefined);

    const results = await Promise.all(
      Array.from({ length: 5 }, () => inbox.processOnce(e, at, handle)),
    );

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(handle).toHaveBeenCalledTimes(1);
  });
});
