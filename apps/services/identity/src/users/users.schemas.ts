import { z } from 'zod';

/** A personal detail: trimmed, 1–100 characters; `null` clears it. */
const personalDetail = z.string().trim().min(1).max(100).nullable();

/**
 * PATCH /me (UC-01.5): only the fields sent change. The nickname is public and
 * unique; first and last name are private (RNF-05). Email and password have
 * their own flows, with verification, so they are not accepted here.
 */
export const updateProfileSchema = z
  .object({
    username: z.string().trim().min(3).max(64),
    firstName: personalDetail,
    lastName: personalDetail,
  })
  .partial()
  .strict()
  .refine((changes) => Object.keys(changes).length > 0, {
    message: 'Send at least one of username, firstName, lastName',
  });
export type UpdateProfileDto = z.infer<typeof updateProfileSchema>;
