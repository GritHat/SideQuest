import { NotFoundException } from '@nestjs/common';

import { FakeClock } from '@sidequest/service-kit';
import type { Notification } from './notification.js';
import { NotificationsService } from './notifications.service.js';
import type { PrismaNotificationRepository } from './prisma-notification.repository.js';
import { NotificationViews } from './notification-views.js';
import type { PrismaUserProfileRepository } from '../user-profiles/prisma-user-profile.repository.js';

/** Views with a profile store that knows nobody: every mentioned user is null. */
const views = new NotificationViews({
  nicknames: async (ids: readonly string[]) =>
    new Map(ids.map((userId) => [userId, null])),
} as unknown as PrismaUserProfileRepository);
const NOW = '2026-12-06T12:00:00.000Z';
const USER = '0193a000-0000-7000-8000-000000000001';
const ID = '0193a000-0000-7000-8000-0000000000aa';

function setup() {
  const repository = {
    listForRecipient: vi.fn(),
    countUnread: vi.fn(),
    markRead: vi.fn(),
    markAllRead: vi.fn(),
  };
  const service = new NotificationsService(
    repository as unknown as PrismaNotificationRepository,
    views,
    new FakeClock(NOW),
  );
  return { repository, service };
}

describe('NotificationsService', () => {
  it('lists the caller’s page and serialises dates as UTC ISO strings', async () => {
    const { repository, service } = setup();
    const item: Notification = {
      id: ID,
      recipientId: USER,
      type: 'quest.attempt.finished',
      payload: { xp: 50 },
      createdAt: new Date('2026-12-06T10:00:00.000Z'),
      readAt: null,
    };
    repository.listForRecipient.mockResolvedValue({
      items: [item],
      nextCursor: ID,
    });

    await expect(service.list(USER, { limit: 1, cursor: ID })).resolves.toEqual(
      {
        items: [
          {
            id: ID,
            type: 'quest.attempt.finished',
            payload: { xp: 50 },
            users: {},
            createdAt: '2026-12-06T10:00:00.000Z',
            readAt: null,
          },
        ],
        nextCursor: ID,
      },
    );
    expect(repository.listForRecipient).toHaveBeenCalledWith(USER, {
      limit: 1,
      before: ID,
    });
  });

  it('marks as read at the clock’s time', async () => {
    const { repository, service } = setup();
    repository.markRead.mockResolvedValue(true);

    await service.markRead(USER, ID);

    expect(repository.markRead).toHaveBeenCalledWith(USER, ID, new Date(NOW));
  });

  it('answers 404 when the notification is missing or someone else’s', async () => {
    const { repository, service } = setup();
    repository.markRead.mockResolvedValue(false);

    await expect(service.markRead(USER, ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('reports how many were marked as read and the unread count', async () => {
    const { repository, service } = setup();
    repository.markAllRead.mockResolvedValue(3);
    repository.countUnread.mockResolvedValue(0);

    await expect(service.markAllRead(USER)).resolves.toEqual({ count: 3 });
    expect(repository.markAllRead).toHaveBeenCalledWith(USER, new Date(NOW));
    await expect(service.unreadCount(USER)).resolves.toEqual({ count: 0 });
  });
});
