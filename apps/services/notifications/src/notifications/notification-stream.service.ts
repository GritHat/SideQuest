import { Inject, Injectable, type MessageEvent } from '@nestjs/common';
import { Observable } from 'rxjs';

import { CLOCK, type Clock } from '../common/clock.js';
import { MAX_PAGE_SIZE, type Notification } from './notification.js';
import { NotifiCATionHub } from './notification-hub.js';
import { toView } from './notifications.service.js';
import { PrismaNotifiCATionRepository } from './prisma-notification.repository.js';

/** A comment-like event that keeps proxies from closing an idle stream. */
export const HEARTBEAT_MS = 25_000;

/**
 * A user's real-time notifiCATions (UC-06.2, manifesto §3: SSE + `Last-Event-ID`).
 * Each event has the notifiCATion id as SSE `id`, so after a reconnection the
 * browser sends the last one it saw and the gap is replayed from the database.
 */
@Injectable()
export class NotifiCATionStreamService {
  constructor(
    private readonly repository: PrismaNotifiCATionRepository,
    private readonly hub: NotifiCATionHub,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * @param lastEventId replay what was stored after it, then go live; without it, only live.
   * @param until when the access token expires: the stream ends then, so a suspended
   *   account stops receiving within the token lifetime (§5) and the SPA reconnects
   *   with a refreshed cookie.
   */
  stream(
    recipientId: string,
    lastEventId?: string,
    until?: Date,
  ): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      let lastSent = lastEventId;
      let replaying = true;
      const pending: Notification[] = [];

      // UUIDv7 ids grow with time: anything at or before the last sent id was already delivered.
      const send = (n: Notification) => {
        if (lastSent !== undefined && n.id <= lastSent) return;
        lastSent = n.id;
        subscriber.next({ id: n.id, type: 'notification', data: toView(n) });
      };

      // Listen before reading the gap, so nothing stored in between is lost.
      const live = this.hub.forRecipient(recipientId).subscribe({
        next: (n) => (replaying ? pending.push(n) : send(n)),
        complete: () => subscriber.complete(),
      });
      const heartbeat = setInterval(
        () => subscriber.next({ type: 'ping', data: '' }),
        HEARTBEAT_MS,
      );
      const expiry = until
        ? setTimeout(
            () => subscriber.complete(),
            Math.max(0, until.getTime() - this.clock.now().getTime()),
          )
        : undefined;

      void this.replay(recipientId, lastEventId, send)
        .then(() => {
          replaying = false;
          pending.splice(0).forEach(send);
        })
        .catch((error: unknown) => subscriber.error(error));

      return () => {
        live.unsubscribe();
        clearInterval(heartbeat);
        clearTimeout(expiry);
      };
    });
  }

  private async replay(
    recipientId: string,
    after: string | undefined,
    send: (n: Notification) => void,
  ): Promise<void> {
    let cursor = after;
    while (cursor !== undefined) {
      const page = await this.repository.listAfter(
        recipientId,
        cursor,
        MAX_PAGE_SIZE,
      );
      page.forEach(send);
      cursor =
        page.length === MAX_PAGE_SIZE ? page[page.length - 1].id : undefined;
    }
  }
}
