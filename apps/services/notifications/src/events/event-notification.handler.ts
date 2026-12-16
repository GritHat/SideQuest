import { Inject, Injectable, Logger } from '@nestjs/common';
import { type EventEnvelope, InvalidEventError } from '@sidequest/messaging';

import { CLOCK, type Clock } from '../common/clock.js';
import { ID_GENERATOR, type IdGenerator } from '../common/id-generator.js';
import { PrismaInbox } from '../inbox/prisma-inbox.js';
import { PrismaXpLedgerRepository } from '../leaderboards/prisma-xp-ledger.repository.js';
import {
  ledgerEntryFor,
  type XpLedgerDraft,
} from '../leaderboards/xp-ledger-events.js';
import type { Notification } from '../notifications/notification.js';
import { NotificationHub } from '../notifications/notification-hub.js';
import { PrismaNotificationRepository } from '../notifications/prisma-notification.repository.js';
import { notificationsFor } from './event-notifications.js';

/**
 * Turns one quest event into notifications and (when applicable) an XP ledger
 * entry, exactly once (manifesto §3, §4): the inbox row, notifications and
 * `xp_ledger` row are written in one transaction, and open SSE streams hear
 * about notifications only after it commits. A redelivered event changes nothing.
 */
@Injectable()
export class EventNotificationHandler {
  private readonly logger = new Logger(EventNotificationHandler.name);

  constructor(
    private readonly inbox: PrismaInbox,
    private readonly repository: PrismaNotificationRepository,
    private readonly xpLedger: PrismaXpLedgerRepository,
    private readonly hub: NotificationHub,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
  ) {}

  /** Throws only for errors worth retrying (e.g. the database is down). */
  async handle(event: EventEnvelope): Promise<void> {
    let drafts;
    let ledgerDraft: XpLedgerDraft | null;
    try {
      drafts = notificationsFor(event);
      ledgerDraft = ledgerEntryFor(event);
    } catch (error) {
      if (error instanceof InvalidEventError) {
        // Retrying cannot fix a payload that breaks its contract: log it and move on.
        this.logger.error(
          `Dropping ${event.type} ${event.eventId}: ${error.message}`,
        );
        return;
      }
      throw error;
    }

    const now = this.clock.now();
    const notifications: Notification[] = drafts.map((draft) => ({
      ...draft,
      id: this.ids.next(),
      createdAt: now,
      readAt: null,
    }));
    const processed = await this.inbox.processOnce(event, now, async (tx) => {
      if (notifications.length > 0) {
        await this.repository.add(
          tx,
          notifications.map(({ readAt: _readAt, ...n }) => ({
            ...n,
            sourceEventId: event.eventId,
          })),
        );
      }
      if (ledgerDraft) {
        await this.xpLedger.append(tx, ledgerDraft, now);
      }
    });
    if (processed) {
      this.hub.publish(notifications);
    }
  }
}
