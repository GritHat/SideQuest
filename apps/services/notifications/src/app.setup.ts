import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureHttpApp } from '@sidequest/service-kit';

export { APP_OPTIONS } from '@sidequest/service-kit';

export const API_PREFIX = 'api/notifications';

/** The shared HTTP pipeline (main.ts and the integration tests) under this service's prefix. */
export function configureApp(
  app: NestExpressApplication,
): NestExpressApplication {
  return configureHttpApp(app, API_PREFIX);
}
