import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import { JwtAuth } from './auth/jwt-auth.provider.js';
import { CLOCK, SystemClock } from './common/clock.js';
import { ID_GENERATOR, UuidV7Generator } from './common/id-generator.js';
import { ProblemDetailsFilter } from './common/problem-details.filter.js';
import { envSchema } from './config/env.schema.js';
import { EventConsumerService } from './events/event-consumer.service.js';
import { EventNotificationHandler } from './events/event-notification.handler.js';
import { HealthController } from './health/health.controller.js';
import { PrismaInbox } from './inbox/prisma-inbox.js';
import { LeaderboardsController } from './leaderboards/leaderboards.controller.js';
import { LeaderboardsService } from './leaderboards/leaderboards.service.js';
import { PrismaLeaderboardRepository } from './leaderboards/prisma-leaderboard.repository.js';
import { PrismaXpLedgerRepository } from './leaderboards/prisma-xp-ledger.repository.js';
import { NotificationHub } from './notifications/notification-hub.js';
import { NotificationViews } from './notifications/notification-views.js';
import { NotificationStreamService } from './notifications/notification-stream.service.js';
import { NotificationsController } from './notifications/notifications.controller.js';
import { NotificationsService } from './notifications/notifications.service.js';
import { PrismaNotificationRepository } from './notifications/prisma-notification.repository.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { PrismaUserProfileRepository } from './user-profiles/prisma-user-profile.repository.js';
import { UserProfileProjection } from './user-profiles/user-profile.projection.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: (config) => envSchema.parse(config),
    }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    // Verify-only: this service never issues tokens (identity does), so no signer and no stores.
    // The global guard makes every route require a user unless it is @Public().
    AuthenticationModule.forRoot({ refreshToken: false }),
    PrismaModule,
  ],
  controllers: [
    HealthController,
    NotificationsController,
    LeaderboardsController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: CLOCK, useClass: SystemClock },
    { provide: ID_GENERATOR, useClass: UuidV7Generator },
    PrismaInbox,
    PrismaNotificationRepository,
    PrismaXpLedgerRepository,
    PrismaLeaderboardRepository,
    LeaderboardsService,
    NotificationsService,
    NotificationHub,
    NotificationStreamService,
    NotificationViews,
    PrismaUserProfileRepository,
    UserProfileProjection,
    EventNotificationHandler,
    EventConsumerService,
    JwtAuth,
  ],
})
export class AppModule {}
