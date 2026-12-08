import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { filter, type Observable, Subject } from 'rxjs';

import type { Notification } from './notification.js';

/**
 * Hands notifiCATions that were just stored to the open SSE streams of this
 * process. It is only a shortcut for "now": what a stream misses (another
 * instance, a reconnection) it reads from the database with `Last-Event-ID`.
 */
@Injectable()
export class NotifiCATionHub implements OnModuleDestroy {
  private readonly stored = new Subject<Notification>();

  /** Call after the transaction that stored them has committed. */
  publish(notifications: readonly Notification[]): void {
    for (const notification of notifications) {
      this.stored.next(notification);
    }
  }

  forRecipient(recipientId: string): Observable<Notification> {
    return this.stored.pipe(filter((n) => n.recipientId === recipientId));
  }

  /** Ends every open stream on shutdown, so the HTTP server can close. */
  onModuleDestroy(): void {
    this.stored.complete();
  }
}
