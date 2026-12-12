import {
  identityUserProfileChangedV1,
  identityUserRegisteredV1,
  identityUserStatusChangedV1,
} from '@sidequest/contracts';
import { type EventEnvelope, readEvent } from '@sidequest/messaging';

import { PrismaUserProfileRepository } from './prisma-user-profile.repository.js';

/** The identity events the projection subscribes to. */
export const USER_PROFILE_EVENT_TYPES = [
  identityUserRegisteredV1.type,
  identityUserProfileChangedV1.type,
  identityUserStatusChangedV1.type,
] as const;

/**
 * Applies one identity.user.* event to `user_profiles`. Idempotent and
 * order-independent thanks to the versioned upserts, so it needs no inbox.
 * Throws `InvalidEventError` when the payload breaks its contract.
 */
export async function applyUserEvent(
  profiles: PrismaUserProfileRepository,
  event: EventEnvelope,
  at: Date,
): Promise<void> {
  const version = event.aggregateVersion;

  const registered = readEvent(identityUserRegisteredV1, event);
  if (registered) {
    const { userId, username } = registered.payload;
    await profiles.setUsername(userId, username, version, at);
    await profiles.setStatus(userId, 'ACTIVE', version, at);
    return;
  }

  const changed = readEvent(identityUserProfileChangedV1, event);
  if (changed) {
    const { userId, username } = changed.payload;
    await profiles.setUsername(userId, username, version, at);
    return;
  }

  const status = readEvent(identityUserStatusChangedV1, event);
  if (status) {
    await profiles.setStatus(
      status.payload.userId,
      status.payload.status,
      version,
      at,
    );
  }
}
