
export type Role = 'user' | 'moderator' | 'admin';
export type UserStatus = 'ACTIVE' | 'SUSPENDED' | 'DISABLED';

export interface User {
  id: string;
  username: string;
  email: string;
  /** Private personal details (UC-01.5): null until the owner sets them. */
  firstName: string | null;
  lastName: string | null;
  /** Whether the owner proved the address to us, e.g. by using a magic link. */
  emailVerified: boolean;
  status: UserStatus;
  roles: Role[];
}
