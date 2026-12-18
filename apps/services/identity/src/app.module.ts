import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import {
  FileTemplateEngine,
  LogMailTransport,
  MailModule,
  SmtpTransport,
} from '@nestjs/mail';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module.js';
import { EventsModule } from './events/events.module.js';
import { JwksModule } from './auth/jwks.module.js';
import { UsersModule } from './users/users.module.js';
import { PrismaRefreshTokenStore } from './prisma/prisma.refreshtoken.store.js';
import { PrismaEmailTokenStore } from './prisma/prisma.email-token.store.js';
import { NoSessionStore } from './prisma/no-session.store.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { envSchema } from './config/env.schema.js';
import { HealthController } from './health/health.controller.js';
import { ProblemDetailsFilter } from '@sidequest/service-kit';

@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    AuthenticationModule.forRootAsync({
      useFactory: (config: ConfigService) => ({
        accessToken: {
          key: readFileSync(config.getOrThrow('JWT_PRIVATE_KEY_FILE'), 'utf8'),
          alg: 'ML-DSA-44',
          kid: config.getOrThrow('JWT_KEY_ID'),
          issuer: config.getOrThrow('JWT_ISSUER'),
          audience: config.getOrThrow('JWT_AUDIENCE'),
          ttl: '10m',
        },
        refreshToken: {
          ttl: '30d',
          absoluteTtl: '90d',
        },
        emailVerification: {
          url: config.getOrThrow<string>('EMAIL_VERIFICATION_URL'),
          ttl: '24h',
        },
        passwordReset: {
          url: config.getOrThrow<string>('PASSWORD_RESET_URL'),
          ttl: '1h',
        },
      }),
      inject: [ConfigService],
    }),
    MailModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const smtpUrl = config.get<string>('SMTP_URL');
        return {
          // No SMTP configured: the email (and its link) is written to the log.
          transport: smtpUrl
            ? new SmtpTransport({ url: smtpUrl })
            : new LogMailTransport(),
          templates: new FileTemplateEngine({
            dir: join(import.meta.dirname, 'mail', 'templates'),
          }),
          from: config.getOrThrow<string>('MAIL_FROM'),
        };
      },
    }),
    AuthorizationModule.forRoot(),
    PrismaModule,
    UsersModule,
    AuthModule,
    JwksModule,
    EventsModule,
    ConfigModule.forRoot({
      isGlobal: true,
      validate: (config) => envSchema.parse(config),
    }),
  ],
  providers: [
    PrismaRefreshTokenStore,
    PrismaEmailTokenStore,
    NoSessionStore,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
  ],
  controllers: [HealthController],
})
export class AppModule {}
