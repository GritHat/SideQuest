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

export const ROLES = ['user', 'moderator', 'admin'] as const;
export const roleSchema = z.enum(ROLES);
export const userStatusSchema = z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']);

/**
 * Private view of the own profile (manifesto §6: public and private views are
 * always distinct). It contains private data (email, first and last name), so
 * it is only for owner-facing responses, never for public views or events.
 */
export const privateUserViewSchema = z.object({
  id: z.uuid(),
  username: z.string(),
  email: z.email(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  emailVerified: z.boolean(),
  status: userStatusSchema,
  roles: z.array(roleSchema),
});

/** GET /admin/users (UC-01.7): a catalog, so limit/offset (manifesto §6). */
export const searchUsersQuerySchema = z
  .object({
    /** Part of the nickname or of the email, case-insensitive. */
    q: z.string().trim().min(1).max(100).optional(),
    role: roleSchema.optional(),
    status: userStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();
export type SearchUsersQuery = z.infer<typeof searchUsersQuerySchema>;

export const changeRoleSchema = z.object({ role: roleSchema }).strict();
export type ChangeRoleDto = z.infer<typeof changeRoleSchema>;
