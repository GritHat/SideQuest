/**
 * Writes openapi.json without a database: the app is created in preview mode,
 * so no provider is instantiated. Run with `pnpm openapi:generate`.
 */
import { writeFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';

process.env.DATABASE_URL ??=
  'postgresql://openapi:openapi@localhost:5432/openapi';
process.env.JWKS_URL ??= 'http://localhost:3000/.well-known/jwks.json';
process.env.JWT_ISSUER ??= 'openapi';
process.env.JWT_AUDIENCE ??= 'openapi';

const { AppModule } = await import('../app.module.js');
const { API_PREFIX, APP_OPTIONS } = await import('../app.setup.js');
const { buildOpenApiDocument } = await import('./openapi.js');

const app = await NestFactory.create<NestExpressApplication>(AppModule, {
  ...APP_OPTIONS,
  preview: true,
  logger: ['error'],
});
app.setGlobalPrefix(API_PREFIX);
writeFileSync(
  'openapi.json',
  `${JSON.stringify(buildOpenApiDocument(app), null, 2)}\n`,
);
await app.close();
console.log('openapi.json written');
