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
import { HealthController } from './health/health.controller.js';
import { PrismaInbox } from './inbox/prisma-inbox.js';
import { NotifiCATionHub } from './notifications/notification-hub.js';
import { NotifiCATionStreamService } from './notifications/notification-stream.service.js';
import { NotifiCATionsController } from './notifications/notifications.controller.js';
import { NotifiCATionsService } from './notifications/notifications.service.js';
import { PrismaNotifiCATionRepository } from './notifications/prisma-notification.repository.js';
import { PrismaModule } from './prisma/prisma.module.js';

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
  controllers: [HealthController, NotifiCATionsController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: CLOCK, useClass: SystemClock },
    { provide: ID_GENERATOR, useClass: UuidV7Generator },
    PrismaInbox,
    PrismaNotifiCATionRepository,
    NotifiCATionsService,
    NotifiCATionHub,
    NotifiCATionStreamService,
    JwtAuth,
  ],
})
export class AppModule {}
