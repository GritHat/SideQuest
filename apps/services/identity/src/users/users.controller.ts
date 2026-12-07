import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';

import type { User } from './user.js';
import { updateProfileSchema, type UpdateProfileDto } from './users.schemas.js';
import { UsersService } from './users.service.js';
import { UserPolicy } from './user.policy.js';

@Controller('')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @HttpCode(200)
  @Can.Anyone()
  getMe(@CurrentUser() currentUser: User) {
    return currentUser;
  }

  /** UC-01.5: the caller changes their nickname and personal details. */
  @Patch('me')
  @HttpCode(200)
  @Can(UserPolicy, 'updateSelf')
  updateMe(
    @CurrentUser() currentUser: User,
    @Body({ schema: updateProfileSchema }) changes: UpdateProfileDto,
  ) {
    return this.usersService.updateProfile(currentUser.id, changes);
  }

  /**
   * Any authenticated user may delete their own account.
   * The service receives the current user's ID, so ownership is enforced there.
   */
  @Delete('me')
  @HttpCode(204)
  @Can(UserPolicy, 'deleteSelf')
  async deleteMe(@CurrentUser() currentUser: User) {
    await this.usersService.deleteUserById(currentUser.id, currentUser);
  }

  @Delete('admin/users/:id')
  @HttpCode(204)
  @Can(UserPolicy, 'manage')
  async deleteUserById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: User,
  ) {
    await this.usersService.deleteUserById(id, currentUser);
  }
}
