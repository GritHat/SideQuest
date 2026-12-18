import type { MessageEvent } from '@nestjs/common';
import { firstValueFrom, type Subscription, toArray, take } from 'rxjs';

import { FakeClock } from '@sidequest/service-kit';
import type { Notification } from './notification.js';
import { NotificationHub } from './notification-hub.js';
import {
  HEARTBEAT_MS,
  NotificationStreamService,
} from './notification-stream.service.js';
import type { PrismaNotificationRepository } from './prisma-notification.repository.js';
import { NotificationViews } from './notification-views.js';
import type { PrismaUserProfileRepository } from '../user-profiles/prisma-user-profile.repository.js';

/** Views with a profile store that knows nobody: every mentioned user is null. */
const views = new NotificationViews({
  nicknames: async (ids: readonly string[]) =>
    new Map(ids.map((userId) => [userId, null])),
} as unknown as PrismaUserProfileRepository);
const ME = '0193a5b0-0000-7000-8000-00000000aaaa';
const OTHER = '0193a5b0-0000-7000-8000-00000000bbbb';
const NOW = new Date('2026-12-07T10:00:00.000Z');

/** Ids that sort like UUIDv7: n = 1, 2, 3… */
const id = (n: number) =>
  `0193a5b0-0000-7000-8000-${n.toString().padStart(12, '0')}`;

const notification = (n: number, recipientId = ME): Notification => ({
  id: id(n),
  recipientId,
  type: 'quest.attempt.accepted',
  payload: { n },
  createdAt: NOW,
  readAt: null,
});

/** The stored notifications of ME, and listAfter over them as the repository does it. */
function fakeRepository(stored: Notification[]) {
  const listAfter = vi.fn(
    async (recipientId: string, afterId: string, limit: number) =>
      stored
        .filter((n) => n.recipientId === recipientId && n.id > afterId)
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, limit),
  );
  return { listAfter } as unknown as PrismaNotificationRepository & {
    listAfter: typeof listAfter;
  };
}

const ids = (events: MessageEvent[]) => events.map((e) => e.id);

describe('NotificationStreamService', () => {
  let hub: NotificationHub;
  let clock: FakeClock;
  let subscription: Subscription | undefined;

  beforeEach(() => {
    hub = new NotificationHub();
    clock = new FakeClock(NOW);
  });
  afterEach(() => {
    subscription?.unsubscribe();
    vi.useRealTimers();
  });

  const service = (stored: Notification[] = []) =>
    new NotificationStreamService(fakeRepository(stored), hub, views, clock);

  /** Subscribes and collects the events. */
  async function collect(
    stream: ReturnType<NotificationStreamService['stream']>,
  ) {
    const events: MessageEvent[] = [];
    let completed = false;
    subscription = stream.subscribe({
      next: (e) => events.push(e),
      complete: () => (completed = true),
    });
    await Promise.resolve();
    return { events, isCompleted: () => completed };
  }

  it('without Last-Event-ID sends only what is stored from now on, and only the recipient’s', async () => {
    const { events } = await collect(service([notification(1)]).stream(ME));

    hub.publish([notification(2, OTHER), notification(3)]);

    await vi.waitFor(() => expect(ids(events)).toEqual([id(3)]));
    expect(events[0]).toMatchObject({
      type: 'notification',
      data: {
        id: id(3),
        type: 'quest.attempt.accepted',
        payload: { n: 3 },
        readAt: null,
      },
    });
    expect(events[0].data).not.toHaveProperty('recipientId');
  });

  it('with Last-Event-ID replays the gap in order, across pages, then goes live', async () => {
    const stored = Array.from({ length: 60 }, (_, i) => notification(i + 1));
    const repository = fakeRepository(stored);
    const stream = new NotificationStreamService(
      repository,
      hub,
      views,
      clock,
    ).stream(ME, id(5));
    const { events } = await collect(stream);
    await vi.waitFor(() => expect(events).toHaveLength(55));

    hub.publish([notification(61)]);

    await vi.waitFor(() => expect(events).toHaveLength(56));
    expect(ids(events)).toEqual(
      Array.from({ length: 56 }, (_, i) => id(i + 6)),
    );
    expect(repository.listAfter).toHaveBeenCalledTimes(2); // 50 + 5
  });

  it('holds what arrives during the replay and sends it once, after the gap', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const stored = [notification(2), notification(3)];
    const repository = fakeRepository(stored);
    const replay = repository.listAfter.getMockImplementation()!;
    repository.listAfter.mockImplementation(async (...args) => {
      await gate;
      return replay(...args);
    });
    const { events } = await collect(
      new NotificationStreamService(repository, hub, views, clock).stream(
        ME,
        id(1),
      ),
    );

    // 3 is both in the database and on the hub; 4 only on the hub.
    hub.publish([notification(3), notification(4)]);
    expect(events).toHaveLength(0);
    release();

    await vi.waitFor(() => expect(ids(events)).toEqual([id(2), id(3), id(4)]));
  });

  it('sends a ping every 25 seconds and ends when the token expires', async () => {
    vi.useFakeTimers();
    const expiresAt = new Date(NOW.getTime() + 60_000);
    const { events, isCompleted } = await collect(
      service().stream(ME, undefined, expiresAt),
    );

    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2);
    expect(events.map((e) => e.type)).toEqual(['ping', 'ping']);
    expect(isCompleted()).toBe(false);

    await vi.advanceTimersByTimeAsync(60_000 - HEARTBEAT_MS * 2);
    expect(isCompleted()).toBe(true);
  });

  it('ends at once if the token is already expired', async () => {
    vi.useFakeTimers();
    const { isCompleted } = await collect(
      service().stream(ME, undefined, new Date(NOW.getTime() - 1)),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(isCompleted()).toBe(true);
  });

  it('ends every stream on shutdown', async () => {
    const stream = service().stream(ME);
    const done = firstValueFrom(stream.pipe(take(1), toArray()), {
      defaultValue: [],
    });
    hub.onModuleDestroy();
    await expect(done).resolves.toEqual([]);
  });
});
