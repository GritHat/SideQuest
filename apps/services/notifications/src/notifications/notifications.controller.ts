import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import type { AuthUser } from '../auth/jwt-auth.provider.js';
import {
  countSchema,
  type ListNotificationsQuery,
  listNotificationsQuerySchema,
  notificationIdSchema,
  notificationPageSchema,
} from './notification.schemas.js';
import { NotificationsService } from './notifications.service.js';

/** The signed-in user's inbox. Every route requires authentication (global guard). */
@ApiTags('Inbox')
@ApiCookieAuth()
@ApiUnauthorizedResponse({
  description: 'Missing, invalid or expired access token',
})
@Controller('inbox')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOkResponse({
    standardSchema: notificationPageSchema,
    description: 'Newest first',
  })
  @ApiBadRequestResponse({ description: 'Invalid limit or cursor' })
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listNotificationsQuerySchema })
    query: ListNotificationsQuery,
  ) {
    return this.notifications.list(user.id, query);
  }

  @Get('unread-count')
  @ApiOkResponse({ standardSchema: countSchema })
  unreadCount(@CurrentUser() user: AuthUser) {
    return this.notifications.unreadCount(user.id);
  }

  @Post('read-all')
  @HttpCode(200)
  @ApiOkResponse({
    standardSchema: countSchema,
    description: 'How many were marked as read',
  })
  markAllRead(@CurrentUser() user: AuthUser) {
    return this.notifications.markAllRead(user.id);
  }

  @Post(':id/read')
  @HttpCode(204)
  @ApiNoContentResponse({
    description: 'Marked as read (also when it already was)',
  })
  @ApiBadRequestResponse({ description: 'The id is not a UUID' })
  @ApiNotFoundResponse({ description: 'No such notification for this user' })
  async markRead(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: notificationIdSchema }) id: string,
  ): Promise<void> {
    await this.notifications.markRead(user.id, id);
  }
}
