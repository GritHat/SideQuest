import { Inject, Injectable, NotFoundException } from '@nestjs/common';

import { CLOCK, type Clock } from '../common/clock.js';
import type { Notification, NotificationPage } from './notification.js';
import { PrismaNotificationRepository } from './prisma-notification.repository.js';

export interface NotificationView {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
  readAt: string | null;
}

/**
 * Use cases of a user's inbox. The caller is always the recipient: every
 * repository call is scoped by their id, which is the ownership policy (§5).
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly repository: PrismaNotificationRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list(
    userId: string,
    query: { limit: number; cursor?: string },
  ): Promise<{ items: NotificationView[]; nextCursor: string | null }> {
    const page: NotificationPage = await this.repository.listForRecipient(
      userId,
      { limit: query.limit, before: query.cursor },
    );
    return { items: page.items.map(toView), nextCursor: page.nextCursor };
  }

  async unreadCount(userId: string): Promise<{ count: number }> {
    return { count: await this.repository.countUnread(userId) };
  }

  /** 404 both when it does not exist and when it is someone else's: no hint either way. */
  async markRead(userId: string, id: string): Promise<void> {
    if (!(await this.repository.markRead(userId, id, this.clock.now()))) {
      throw new NotFoundException('Notification not found');
    }
  }

  async markAllRead(userId: string): Promise<{ count: number }> {
    return {
      count: await this.repository.markAllRead(userId, this.clock.now()),
    };
  }
}

export function toView(n: Notification): NotificationView {
  return {
    id: n.id,
    type: n.type,
    payload: n.payload,
    createdAt: n.createdAt.toISOString(),
    readAt: n.readAt?.toISOString() ?? null,
  };
}
