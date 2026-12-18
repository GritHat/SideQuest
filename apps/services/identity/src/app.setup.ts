import { RequestMethod } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureHttpApp } from '@sidequest/service-kit';

export { APP_OPTIONS } from '@sidequest/service-kit';

export const API_PREFIX = 'api/identity';

/** The shared HTTP pipeline (main.ts and the integration tests) under this service's prefix. */
export function configureApp(
  app: NestExpressApplication,
): NestExpressApplication {
  // The JWKS lives at the well-known path that token verifiers expect.
  return configureHttpApp(app, API_PREFIX, {
    exclude: [{ path: '.well-known/jwks.json', method: RequestMethod.GET }],
  });
}
