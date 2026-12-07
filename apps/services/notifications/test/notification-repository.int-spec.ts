import { UuidV7Generator } from '../src/common/id-generator.js';
import { PrismaInbox } from '../src/inbox/prisma-inbox.js';
import type { NewNotification } from '../src/notifications/notification.js';
import { PrismaNotificationRepository } from '../src/notifications/prisma-notification.repository.js';
import { createPrisma } from './prisma.js';

describe('PrismaNotificationRepository', () => {
  const prisma = createPrisma();
  const repository = new PrismaNotificationRepository(prisma);
  const inbox = new PrismaInbox(prisma);
  const ids = new UuidV7Generator();
  const createdAt = new Date('2026-12-05T10:00:00.000Z');
  const readAt = new Date('2026-12-05T11:00:00.000Z');

  afterAll(() => prisma.$disconnect());

  const notification = (
    recipientId: string,
    overrides: Partial<NewNotification> = {},
  ): NewNotification => ({
    id: ids.next(),
    recipientId,
    type: 'mission.published',
    payload: { missionTitle: 'Castel Sant’Elmo' },
    sourceEventId: ids.next(),
    createdAt,
    ...overrides,
  });

  /** Stores notifications the way the event consumer will: inside the inbox transaction. */
  async function seed(...items: NewNotification[]): Promise<void> {
    await inbox.processOnce(
      { eventId: ids.next(), type: 'test.seed.v1' },
      createdAt,
      async (tx) => {
        await repository.add(tx, items);
      },
    );
  }

  it('ignores a second notification for the same event and recipient', async () => {
    const recipient = ids.next();
    const first = notification(recipient);

    await seed(first, { ...first, id: ids.next() });

    await expect(repository.countUnread(recipient)).resolves.toBe(1);
  });

  it('pages newest first with a cursor and only returns the recipient’s own notifications', async () => {
    const recipient = ids.next();
    const items = Array.from({ length: 5 }, () => notification(recipient));
    await seed(...items, notification(ids.next()));
    const newestFirst = items.map((n) => n.id).reverse();

    const first = await repository.listForRecipient(recipient, { limit: 2 });
    const second = await repository.listForRecipient(recipient, {
      limit: 2,
      before: first.nextCursor ?? undefined,
    });
    const last = await repository.listForRecipient(recipient, {
      limit: 2,
      before: second.nextCursor ?? undefined,
    });

    expect(first.items.map((n) => n.id)).toEqual(newestFirst.slice(0, 2));
    expect(second.items.map((n) => n.id)).toEqual(newestFirst.slice(2, 4));
    expect(last.items.map((n) => n.id)).toEqual(newestFirst.slice(4));
    expect(last.nextCursor).toBeNull();
    expect(first.items[0]).toEqual({
      id: items[4].id,
      recipientId: recipient,
      type: 'mission.published',
      payload: { missionTitle: 'Castel Sant’Elmo' },
      createdAt,
      readAt: null,
    });
  });

  it('clamps the page size between 1 and 50', async () => {
    const recipient = ids.next();
    await seed(...Array.from({ length: 52 }, () => notification(recipient)));

    const big = await repository.listForRecipient(recipient, { limit: 1000 });
    const zero = await repository.listForRecipient(recipient, { limit: 0 });

    expect(big.items).toHaveLength(50);
    expect(big.nextCursor).not.toBeNull();
    expect(zero.items).toHaveLength(1);
  });

  it('replays the notifications after a given id, oldest first', async () => {
    const recipient = ids.next();
    const items = Array.from({ length: 4 }, () => notification(recipient));
    await seed(...items);

    const replay = await repository.listAfter(recipient, items[1].id, 50);

    expect(replay.map((n) => n.id)).toEqual([items[2].id, items[3].id]);
  });

  it('marks a notification as read idempotently, only for its recipient', async () => {
    const recipient = ids.next();
    const stranger = ids.next();
    const item = notification(recipient);
    await seed(item);

    await expect(repository.markRead(stranger, item.id, readAt)).resolves.toBe(
      false,
    );
    await expect(repository.countUnread(recipient)).resolves.toBe(1);

    await expect(repository.markRead(recipient, item.id, readAt)).resolves.toBe(
      true,
    );
    await expect(
      repository.markRead(
        recipient,
        item.id,
        new Date('2026-12-06T00:00:00.000Z'),
      ),
    ).resolves.toBe(true);

    const [stored] = (
      await repository.listForRecipient(recipient, { limit: 1 })
    ).items;
    expect(stored.readAt).toEqual(readAt);
    await expect(
      repository.markRead(recipient, ids.next(), readAt),
    ).resolves.toBe(false);
  });

  it('marks all of a recipient’s notifications as read', async () => {
    const recipient = ids.next();
    const other = ids.next();
    await seed(
      notification(recipient),
      notification(recipient),
      notification(other),
    );

    await expect(repository.markAllRead(recipient, readAt)).resolves.toBe(2);
    await expect(repository.countUnread(recipient)).resolves.toBe(0);
    await expect(repository.countUnread(other)).resolves.toBe(1);
  });
});
