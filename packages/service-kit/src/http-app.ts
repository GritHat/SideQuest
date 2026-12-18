import {
  BadRequestException,
  type GlobalPrefixOptions,
  type NestApplicationOptions,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';

/** Options for NestFactory.create / createNestApplication: built-in cookie parsing. */
export const APP_OPTIONS: NestApplicationOptions = { cookies: {} };

/**
 * The HTTP pipeline of every service, shared by main.ts and the integration tests
 * so that tests run the exact production configuration.
 */
export function configureHttpApp(
  app: NestExpressApplication,
  prefix: string,
  prefixOptions?: GlobalPrefixOptions,
): NestExpressApplication {
  const config = app.get(ConfigService);

  app.set('trust proxy', config.get<boolean | string[]>('TRUST_PROXY', false));
  app.enableCsrfProtection({
    trustedOrigins: config.get<string[]>('TRUSTED_ORIGINS', []),
  });
  app.useSecurityHeaders();
  app.enableShutdownHooks();
  app.setGlobalPrefix(prefix, prefixOptions);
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
