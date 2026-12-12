import { Policy } from '@nestjs/authorization';
import type { Ability, PolicyBefore } from '@nestjs/authorization';
import type { User } from './user.js';

const isAdmin = (user: User | null) => !!user?.roles.includes('admin');

/**
 * Policy for user-management actions.
 *
 * `before()` runs first on every ability: admins are allowed everything
 * without needing an explicit check in each method. Non-admins fall through
 * to the individual ability that decides.
 */

@Policy()
export class UserPolicy implements PolicyBefore<User, Ability<UserPolicy>> {
  before(
    user: User | null,
    _ability: Ability<UserPolicy>,
  ): boolean | undefined {
    return isAdmin(user) ? true : undefined;
  }

  deleteSelf(user: User | null): boolean {
    return user !== null;
  }

  updateSelf(user: User | null): boolean {
    return user !== null;
  }

  manage(_user: User | null): boolean {
    return false;
  }
}
