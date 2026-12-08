import { z } from 'zod';

import { MAX_PAGE_SIZE } from './notification.js';

export const listNotifiCATionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
  /** `nextCursor` of the previous page. */
  cursor: z.uuid().optional(),
});
export type ListNotifiCATionsQuery = z.infer<
  typeof listNotifiCATionsQuerySchema
>;

export const notifiCATionIdSchema = z.uuid();

/** What the owner sees: no recipient id (it is the caller) and no source event id. */
export const notifiCATionViewSchema = z.object({
  id: z.uuid(),
  type: z.string(),
  payload: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().nullable(),
});

export const notifiCATionPageSchema = z.object({
  items: z.array(notifiCATionViewSchema),
  nextCursor: z.uuid().nullable(),
});

export const countSchema = z.object({ count: z.number().int().min(0) });
