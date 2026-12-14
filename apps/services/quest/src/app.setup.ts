import {
  BadRequestException,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestApplicationOptions } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

import { MAX_EVIDENCE_FILE_BYTES } from './attempts/domain/evidence.js';

export const API_PREFIX = 'api/quests';

/** Options for NestFactory.create / createNestApplication: built-in cookie parsing. */
export const APP_OPTIONS: NestApplicationOptions = { cookies: {} };

/**
 * HTTP pipeline shared by main.ts and the integration tests, so tests run the
 * exact production configuration.
 */
export function configureApp(
  app: NestExpressApplication,
): NestExpressApplication {
  const config = app.get(ConfigService);

  app.set('trust proxy', config.get<boolean | string[]>('TRUST_PROXY', false));
  app.enableCsrfProtection({
    trustedOrigins: config.get<string[]>('TRUSTED_ORIGINS', []),
  });
  app.useSecurityHeaders();
  app.enableShutdownHooks();
  app.useBodyParser('raw', {
    type: ['image/*', 'application/octet-stream'],
    limit: MAX_EVIDENCE_FILE_BYTES,
  });
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      exceptionFactory: (issues) =>
        new BadRequestException({
          message: 'Validation failed',
          errors: issues.map((issue) => ({
            path: (issue.path ?? [])
              .map((p) => (typeof p === 'object' ? String(p.key) : String(p)))
              .join('.'),
            message: issue.message,
          })),
        }),
    }),
  );
  return app;
}
