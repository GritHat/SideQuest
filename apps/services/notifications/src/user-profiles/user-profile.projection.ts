import { Inject, Injectable, Logger } from '@nestjs/common';
import { type EventEnvelope, InvalidEventError } from '@sidequest/messaging';

import { CLOCK, type Clock } from '@sidequest/service-kit';
import { PrismaUserProfileRepository } from './prisma-user-profile.repository.js';
import { applyUserEvent } from './user-profile-events.js';

/** Keeps `user_profiles` in step with identity (manifesto §3: nicknames via identity.user.*). */
@Injectable()
export class UserProfileProjection {
  private readonly logger = new Logger(UserProfileProjection.name);

  constructor(
    private readonly profiles: PrismaUserProfileRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Throws only for errors worth retrying (e.g. the database is down). */
  async handle(event: EventEnvelope): Promise<void> {
    try {
      await applyUserEvent(this.profiles, event, this.clock.now());
    } catch (error) {
      if (error instanceof InvalidEventError) {
        this.logger.error(
          `Dropping ${event.type} ${event.eventId}: ${error.message}`,
        );
        return;
      }
      throw error;
    }
  }
}
