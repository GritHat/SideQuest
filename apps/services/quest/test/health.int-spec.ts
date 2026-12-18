import request from 'supertest';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { inject } from 'vitest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: inject('databaseUrl'),
  JWKS_URL: 'http://localhost:3000/.well-known/jwks.json',
  JWT_ISSUER: 'sidequest-identity',
  JWT_AUDIENCE: 'sidequest-api',
});

const { AppModule } = await import('../src/app.module.js');
const { APP_OPTIONS, configureApp } = await import('../src/app.setup.js');
const { AttemptsService } =
  await import('../src/attempts/application/attempts.service.js');
const { MissionsService } =
  await import('../src/missions/application/missions.service.js');
const { buildOpenApiDocument } = await import('../src/openapi/openapi.js');
const { PrismaService } = await import('../src/prisma/prisma.service.js');

let app: NestExpressApplication;

describe('Health', () => {
  it('GET /api/quests/health returns 200 ok', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/quests/health')
      .expect(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('resolves application services and builds the OpenAPI document', () => {
    expect(app.get(MissionsService)).toBeDefined();
    expect(app.get(AttemptsService)).toBeDefined();
    const doc = buildOpenApiDocument(app);
    expect(doc.openapi).toMatch(/^3\./);
    expect(doc.paths).toBeDefined();
  });

  it('the database has the PostGIS extension the schema depends on', async () => {
    const prisma = app.get(PrismaService);
    const rows = await prisma.$queryRaw<Array<{ version: string }>>`
      SELECT PostGIS_Version() AS version
    `;
    expect(rows).toHaveLength(1);
    // PostGIS_Version() returns e.g. "3.5 USE_GEOS=1 USE_PROJ=1 USE_STATS=1".
    expect(rows[0].version).toMatch(/^\d+\.\d+/);
  });
});

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = configureApp(
    moduleRef.createNestApplication<NestExpressApplication>(APP_OPTIONS),
  );
  await app.init();
});

afterAll(() => app?.close());
