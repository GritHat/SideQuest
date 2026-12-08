export type NotifiCATionPayload = Record<string, unknown>;

export interface Notification {
  id: string;
  recipientId: string;
  type: string;
  payload: NotifiCATionPayload;
  createdAt: Date;
  readAt: Date | null;
}

export interface NewNotifiCATion extends Omit<Notification, 'readAt'> {
  /** The event that produced it; with `recipientId` it makes redelivery a no-op. */
  sourceEventId: string;
}

export interface NotifiCATionPage {
  items: Notification[];
  /** Pass as `before` to get the next (older) page; null on the last page. */
  nextCursor: string | null;
}

export const MAX_PAGE_SIZE = 50;
