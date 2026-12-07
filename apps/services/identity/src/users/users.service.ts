import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { TokenService } from '@nestjs/authentication';
import { UserStatus } from '@prisma/client';

import type { User } from './user.js';
import type { UpdateProfileDto } from './users.schemas.js';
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

  async changeStatus(id: string, status: UserStatus, actor: User): Promise<User> {
    if (!actor.roles.includes('admin')) {
      throw new ForbiddenException('Only admins can change user status');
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
