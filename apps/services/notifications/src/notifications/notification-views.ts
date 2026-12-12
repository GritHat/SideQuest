import { Injectable } from '@nestjs/common';

import { PrismaUserProfileRepository } from '../user-profiles/prisma-user-profile.repository.js';
import type { Notification } from './notification.js';

/** Payload fields that hold a user id the SPA shows as a nickname. */
export const USER_ID_FIELDS = ['explorerId', 'authorId'] as const;

export interface NotificationView {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  /** Nickname of every user the payload mentions; null = deleted account (RD-12) or not known yet. */
  users: Record<string, string | null>;
  createdAt: string;
  readAt: string | null;
}

/**
 * Builds what the owner sees. Nicknames are read now, not copied into the
 * notification when it was stored: a renamed or deleted user is shown as they
 * are today, in old notifications too.
 */
@Injectable()
export class NotificationViews {
  constructor(private readonly profiles: PrismaUserProfileRepository) {}

  async render(
    notifications: readonly Notification[],
  ): Promise<NotificationView[]> {
    const nicknames = await this.profiles.nicknames(
      notifications.flatMap(mentionedUsers),
    );
    return notifications.map((n) => ({
      id: n.id,
      type: n.type,
      payload: n.payload,
      users: Object.fromEntries(
        mentionedUsers(n).map((id) => [id, nicknames.get(id) ?? null]),
      ),
      createdAt: n.createdAt.toISOString(),
      readAt: n.readAt?.toISOString() ?? null,
    }));
  }
}

function mentionedUsers(n: Notification): string[] {
  return USER_ID_FIELDS.map((field) => n.payload[field]).filter(
    (value): value is string => typeof value === 'string',
  );
}
