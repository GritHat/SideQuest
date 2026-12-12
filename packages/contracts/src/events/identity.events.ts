import { defineEvent } from '@sidequest/messaging/envelope';
import { z } from 'zod';

const nicknameSchema = z.string().trim().min(3).max(64);
const isoTimestampSchema = z.iso.datetime({ offset: true });
const userStatusSchema = z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']);

/**
 * Identity v1 event payloads (manifesto §3, A-07, RNF-05).
 * Only public identifiers, nicknames and account statuses travel over events:
 * never passwords, tokens, email addresses, firstName or lastName.
 */
export const identityUserRegisteredPayloadSchema = z
  .object({
    userId: z.uuid(),
    username: nicknameSchema,
    registeredAt: isoTimestampSchema,
  })
  .strict();
export type IdentityUserRegisteredPayload = z.infer<
  typeof identityUserRegisteredPayloadSchema
>;

export const identityUserRegisteredV1 = defineEvent(
  'identity.user.registered.v1',
  identityUserRegisteredPayloadSchema,
);

export const identityUserProfileChangedPayloadSchema = z
  .object({
    userId: z.uuid(),
    username: nicknameSchema,
    changedAt: isoTimestampSchema,
  })
  .strict();
export type IdentityUserProfileChangedPayload = z.infer<
  typeof identityUserProfileChangedPayloadSchema
>;

export const identityUserProfileChangedV1 = defineEvent(
  'identity.user.profile-changed.v1',
  identityUserProfileChangedPayloadSchema,
);

export const identityUserStatusChangedPayloadSchema = z
  .object({
    userId: z.uuid(),
    status: userStatusSchema,
    changedAt: isoTimestampSchema,
  })
  .strict();
export type IdentityUserStatusChangedPayload = z.infer<
  typeof identityUserStatusChangedPayloadSchema
>;

export const identityUserStatusChangedV1 = defineEvent(
  'identity.user.status-changed.v1',
  identityUserStatusChangedPayloadSchema,
);

export const IDENTITY_EVENTS_V1 = [
  identityUserRegisteredV1,
  identityUserProfileChangedV1,
  identityUserStatusChangedV1,
] as const;
