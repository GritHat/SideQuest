import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { UserStatus } from '@prisma/client';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';

import type { User } from './user.js';
import {
  changeRoleSchema,
  searchUsersQuerySchema,
  updateProfileSchema,
  type ChangeRoleDto,
  type SearchUsersQuery,
  type UpdateProfileDto,
} from './users.schemas.js';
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
   * Any authentiCATed user may delete their own account.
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

  /** UC-01.7: search by nickname or email, role and status; newest first. */
  @Get('admin/users')
  @HttpCode(200)
  @Can(UserPolicy, 'manage')
  searchUsers(@Query({ schema: searchUsersQuerySchema }) query: SearchUsersQuery) {
    return this.usersService.search(query);
  }

  /** UC-01.7: the user's sessions are revoked, so the new role applies at their next sign-in. */
  @Post('admin/users/:id/role')
  @HttpCode(200)
  @Can(UserPolicy, 'manage')
  changeRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: changeRoleSchema }) { role }: ChangeRoleDto,
    @CurrentUser() currentUser: User,
  ) {
    return this.usersService.changeRole(id, role, currentUser);
  }

  /** UC-01.7: revokes every session; the user can no longer sign in or use a token. */
  @Post('admin/users/:id/suspend')
  @HttpCode(200)
  @Can(UserPolicy, 'manage')
  suspend(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() currentUser: User) {
    return this.usersService.changeStatus(id, UserStatus.SUSPENDED, currentUser);
  }

  @Post('admin/users/:id/reactivate')
  @HttpCode(200)
  @Can(UserPolicy, 'manage')
  reactivate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() currentUser: User) {
    return this.usersService.changeStatus(id, UserStatus.ACTIVE, currentUser);
  }
}
