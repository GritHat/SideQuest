import {
  Controller,
  Get,
  Headers,
  HttpCode,
  type MessageEvent,
  Param,
  Post,
  Query,
  Sse,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiHeader,
  ApiOkResponse,
  ApiProduces,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Observable } from 'rxjs';

import type { AuthUser } from '../auth/jwt-auth.provider.js';
import {
  countSchema,
  type ListNotificationsQuery,
  listNotificationsQuerySchema,
  notificationIdSchema,
  notificationPageSchema,
} from './notification.schemas.js';
import { NotificationStreamService } from './notification-stream.service.js';
import { NotificationsService } from './notifications.service.js';

/** The signed-in user's inbox. Every route requires authentication (global guard). */
@ApiTags('Inbox')
@ApiCookieAuth()
@ApiUnauthorizedResponse({
  description: 'Missing, invalid or expired access token',
})
@Controller('inbox')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly notificationStream: NotificationStreamService,
  ) {}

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

  @Sse('stream')
  @ApiProduces('text/event-stream')
  @ApiHeader({
    name: 'Last-Event-ID',
    required: false,
    description:
      'Sent by the browser on reconnection: the notifications stored after it are replayed first',
  })
  @ApiQuery({
    name: 'lastEventId',
    required: false,
    description:
      'The same, for a stream the SPA opens again itself (a new EventSource sends no Last-Event-ID). The header wins.',
  })
  @ApiOkResponse({
    description:
      'Server-sent events: `notification` (id = notification id, data = the notification as in the list) ' +
      'and `ping` every 25 s. The stream ends when the access token expires; reconnect after a refresh.',
  })
  stream(
    @CurrentUser() user: AuthUser,
    @Headers('last-event-id') lastEventId?: string,
    @Query('lastEventId') lastEventIdQuery?: string,
  ): Observable<MessageEvent> {
    // A malformed id cannot come from us: ignore it rather than break the reconnection.
    const after = notificationIdSchema.safeParse(
      lastEventId ?? lastEventIdQuery,
    );
    return this.notificationStream.stream(
      user.id,
      after.success ? after.data : undefined,
      user.expiresAt,
    );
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
