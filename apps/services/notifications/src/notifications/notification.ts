export type NotificationPayload = Record<string, unknown>;

export interface Notification {
  id: string;
  recipientId: string;
  type: string;
  payload: NotificationPayload;
  createdAt: Date;
  readAt: Date | null;
}

export interface NewNotification extends Omit<Notification, 'readAt'> {
  /** The event that produced it; with `recipientId` it makes redelivery a no-op. */
  sourceEventId: string;
}

export interface NotificationPage {
  items: Notification[];
  /** Pass as `before` to get the next (older) page; null on the last page. */
  nextCursor: string | null;
}

export const MAX_PAGE_SIZE = 50;
