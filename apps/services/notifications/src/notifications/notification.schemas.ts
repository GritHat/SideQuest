import { z } from 'zod';

import { MAX_PAGE_SIZE } from './notification.js';

export const listNotificationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
  /** `nextCursor` of the previous page. */
  cursor: z.uuid().optional(),
});
export type ListNotificationsQuery = z.infer<
  typeof listNotificationsQuerySchema
>;

export const notificationIdSchema = z.uuid();

/** What the owner sees: no recipient id (it is the caller) and no source event id. */
export const notificationViewSchema = z.object({
  id: z.uuid(),
  type: z.string(),
  payload: z.record(z.string(), z.unknown()),
  /** Nickname of each user id in the payload; null for a deleted account (RD-12) or one not known yet. */
  users: z.record(z.uuid(), z.string().nullable()),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().nullable(),
});

export const notificationPageSchema = z.object({
  items: z.array(notificationViewSchema),
  nextCursor: z.uuid().nullable(),
});

export const countSchema = z.object({ count: z.number().int().min(0) });
