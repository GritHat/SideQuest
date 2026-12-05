import { Injectable } from '@nestjs/common';

import { type Prisma, PrismaService } from '../prisma/prisma.service.js';
import {
  MAX_PAGE_SIZE,
  type NewNotification,
  type Notification,
  type NotificationPage,
  type NotificationPayload,
} from './notification.js';

type Row = Prisma.NotificationGetPayload<object>;

/**
 * Every query is scoped by `recipientId`: a user can only ever read or change
 * their own notifications (manifesto §5, policy enforced on the owner's data).
 * UUIDv7 ids sort by creation time, so the id is also the cursor.
 */
@Injectable()
export class PrismaNotificationRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Inserts inside the inbox transaction; duplicates (same event and recipient) are ignored. */
  async add(
    tx: Prisma.TransactionClient,
    notifications: NewNotification[],
  ): Promise<number> {
    const { count } = await tx.notification.createMany({
      data: notifications.map((n) => ({
        id: n.id,
        recipientId: n.recipientId,
        type: n.type,
        payload: n.payload as Prisma.InputJsonObject,
        sourceEventId: n.sourceEventId,
        createdAt: n.createdAt,
      })),
      skipDuplicates: true,
    });
    return count;
  }

  /** Newest first; `before` is the `nextCursor` of the previous page. */
  async listForRecipient(
    recipientId: string,
    options: { limit: number; before?: string },
  ): Promise<NotificationPage> {
    const limit = clampLimit(options.limit);
    const rows = await this.prisma.notification.findMany({
      where: {
        recipientId,
        ...(options.before ? { id: { lt: options.before } } : {}),
      },
      orderBy: { id: 'desc' },
      take: limit + 1,
    });
    const items = rows.slice(0, limit).map(toNotification);
    return {
      items,
      nextCursor: rows.length > limit ? items[items.length - 1].id : null,
    };
  }

  /** Oldest first, strictly after `afterId`: replays the gap after an SSE reconnection (`Last-Event-ID`). */
  async listAfter(
    recipientId: string,
    afterId: string,
    limit: number,
  ): Promise<Notification[]> {
    const rows = await this.prisma.notification.findMany({
      where: { recipientId, id: { gt: afterId } },
      orderBy: { id: 'asc' },
      take: clampLimit(limit),
    });
    return rows.map(toNotification);
  }

  /** Idempotent. Returns false when the notification does not exist or belongs to someone else. */
  async markRead(recipientId: string, id: string, at: Date): Promise<boolean> {
    const { count } = await this.prisma.notification.updateMany({
      where: { id, recipientId, readAt: null },
      data: { readAt: at },
    });
    if (count > 0) {
      return true;
    }
    const existing = await this.prisma.notification.count({
      where: { id, recipientId },
    });
    return existing > 0;
  }

  async markAllRead(recipientId: string, at: Date): Promise<number> {
    const { count } = await this.prisma.notification.updateMany({
      where: { recipientId, readAt: null },
      data: { readAt: at },
    });
    return count;
  }

  countUnread(recipientId: string): Promise<number> {
    return this.prisma.notification.count({
      where: { recipientId, readAt: null },
    });
  }
}

function clampLimit(limit: number): number {
  return Math.min(Math.max(Math.trunc(limit), 1), MAX_PAGE_SIZE);
}

function toNotification(row: Row): Notification {
  return {
    id: row.id,
    recipientId: row.recipientId,
    type: row.type,
    payload: row.payload as NotificationPayload,
    createdAt: row.createdAt,
    readAt: row.readAt,
  };
}
