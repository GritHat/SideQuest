import { Inject, Injectable, NotFoundException } from '@nestjs/common';

import { CLOCK, type Clock } from '@sidequest/service-kit';
import type { NotificationPage } from './notification.js';
import {
  type NotificationView,
  NotificationViews,
} from './notification-views.js';
import { PrismaNotificationRepository } from './prisma-notification.repository.js';

/**
 * Use cases of a user's inbox. The caller is always the recipient: every
 * repository call is scoped by their id, which is the ownership policy (§5).
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly repository: PrismaNotificationRepository,
    private readonly views: NotificationViews,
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
    return {
      items: await this.views.render(page.items),
      nextCursor: page.nextCursor,
    };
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
