import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { TokenService } from '@nestjs/authentication';
import { UserStatus } from '@prisma/client';

import type { Role, User } from './user.js';
import type { SearchUsersQuery, UpdateProfileDto } from './users.schemas.js';
import { UsersRepository } from './users.repository.js';

@Injectable()
export class UsersService {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly tokenService: TokenService,
  ) {}

  /**
   * The caller changes their own profile (UC-01.5): the id always comes from the
   * session, never from the request. A nickname already taken by someone else is 409.
   */
  async updateProfile(userId: string, changes: UpdateProfileDto): Promise<User> {
    if (changes.username !== undefined) {
      const owner = await this.usersRepository.findByUsername(changes.username);
      if (owner && owner.id !== userId) {
        throw new ConflictException('Username already taken');
      }
    }
    try {
      return await this.usersRepository.updateProfile(userId, changes);
    } catch (error) {
      // Someone took the nickname between the check and the write.
      if ((error as { code?: string })?.code === 'P2002') {
        throw new ConflictException('Username already taken');
      }
      throw error;
    }
  }

  async deleteUserById(id: string, currentUser: User): Promise<void> {
    if (!currentUser.roles.includes('admin') && currentUser.id !== id) {
      throw new ForbiddenException('You can only delete your own account');
    }

    const user = await this.usersRepository.findById(id);
    if (!user) {
      throw new NotFoundException('User not found');
    }
    await this.tokenService.revokeAll(id);
    await this.usersRepository.deleteUserById(id);
  }

  /** UC-01.7: admins search users by nickname or email, role and status. */
  search(query: SearchUsersQuery): Promise<{ items: User[]; total: number }> {
    return this.usersRepository.search(query);
  }

  /**
   * UC-01.7: an admin changes another user's role. The role travels in the access
   * and refresh tokens, so the user's sessions are revoked: they sign in again and
   * get tokens with the new role. An admin cannot change their own role, so the
   * last admin cannot lock everyone out by mistake.
   */
  async changeRole(id: string, role: Role, actor: User): Promise<User> {
    if (!actor.roles.includes('admin')) {
      throw new ForbiddenException('Only admins can change roles');
    }
    if (actor.id === id) {
      throw new ConflictException('Admins cannot change their own role');
    }
    const user = await this.usersRepository.findById(id);
    if (!user) {
      throw new NotFoundException('User not found');
    }
    if (user.roles.includes(role)) {
      return user;
    }
    const updated = await this.usersRepository.updateRole(id, role);
    await this.tokenService.revokeAll(id);
    return updated;
  }

  /**
   * UC-01.7: suspend (sessions revoked, sign-in refused) or reactivate a user.
   * An admin cannot suspend themselves.
   */
  async changeStatus(id: string, status: UserStatus, actor: User): Promise<User> {
    if (!actor.roles.includes('admin')) {
      throw new ForbiddenException('Only admins can change user status');
    }
    if (actor.id === id) {
      throw new ConflictException('Admins cannot change their own status');
    }

    const user = await this.usersRepository.findById(id);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const updated = await this.usersRepository.updateStatus(id, status);
    if (status !== UserStatus.ACTIVE) {
      await this.tokenService.revokeAll(id);
    }
    return updated;
  }
}
