import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Controller, ForbiddenException, Get } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  CurrentUser,
  JwtSigner,
  type JwtSignerOptions,
} from '@nestjs/authentication';

import { APP_OPTIONS, configureApp } from '../app.setup.js';
import { type AuthUser, readCookie } from './jwt-auth.provider.js';

const ISSUER = 'sidequest-identity-test';
const AUDIENCE = 'sidequest-api-test';
const KID_1 = 'quest-test-key-1';
const KID_2 = 'quest-test-key-2';

@Controller('__test-protected')
class TestProtectedController {
  @Get()
  whoami(@CurrentUser() user: AuthUser) {
    return { id: user.id, roles: user.roles };
  }

  @Get('admin')
  adminOnly(@CurrentUser() user: AuthUser) {
    if (!user.roles.includes('admin')) {
      throw new ForbiddenException('Admin role required');
    }
    return { ok: true };
  }
}

function toPublicJwk(publicKey: KeyObject, kid: string) {
  return {
    ...publicKey.export({ format: 'jwk' }),
    kid,
    use: 'sig',
    alg: 'ML-DSA-44',
  };
}

describe('readCookie', () => {
  it('extracts and URI-decodes the named cookie among multiple cookies', () => {
    expect(
      readCookie('other=1; sq_access=tok%2Een; flag=true', 'sq_access'),
    ).toBe('tok.en');
  });

  it('returns undefined when absent or malformed without throwing', () => {
    expect(readCookie(undefined, 'sq_access')).toBeUndefined();
    expect(readCookie('other=1', 'sq_access')).toBeUndefined();
    expect(readCookie('sq_access=%E0%A4%A', 'sq_access')).toBeUndefined();
  });
});

describe('JwtAuth (ML-DSA-44 JWKS verification & global guard)', () => {
  let jwksServer: Server;
  let jwksUrl: string;
  let jwksKeys: Record<string, unknown>[];
  let jwksRequests = 0;
  let key1: KeyObject;
  let app: NestExpressApplication;
  let baseUrl: string;

  const sign = (
    claims: Record<string, unknown>,
    options: Partial<JwtSignerOptions> = {},
  ) =>
    new JwtSigner({
      key: key1,
      alg: 'ML-DSA-44',
      kid: KID_1,
      issuer: ISSUER,
      audience: AUDIENCE,
      ttl: '10m',
      ...options,
    }).sign(claims);

  beforeAll(async () => {
    const pair1 = generateKeyPairSync('ml-dsa-44');
    key1 = pair1.privateKey;
    jwksKeys = [toPublicJwk(pair1.publicKey, KID_1)];

    jwksServer = createServer((_req, res) => {
      jwksRequests += 1;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ keys: jwksKeys }));
    });
    await new Promise<void>((resolve) =>
      jwksServer.listen(0, '127.0.0.1', resolve),
    );
    const { port } = jwksServer.address() as AddressInfo;
    jwksUrl = `http://127.0.0.1:${port}/.well-known/jwks.json`;

    Object.assign(process.env, {
      DATABASE_URL: 'postgresql://quest:quest@localhost:5433/quest',
      JWKS_URL: jwksUrl,
      JWT_ISSUER: ISSUER,
      JWT_AUDIENCE: AUDIENCE,
    });
    const { AppModule } = await import('../app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [TestProtectedController],
    }).compile();
    app = configureApp(
      moduleRef.createNestApplication<NestExpressApplication>(APP_OPTIONS),
    );
    await app.listen(0, '127.0.0.1');
    const appPort = (app.getHttpServer().address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${appPort}`;
  });

  afterAll(async () => {
    await app?.close();
    await new Promise<void>((resolve) => jwksServer.close(() => resolve()));
  });

  it('keeps @Public() /api/quests/health accessible without a token (200)', async () => {
    const res = await fetch(`${baseUrl}/api/quests/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('authenticates via Authorization: Bearer and returns AuthUser { id, roles } (200)', async () => {
    const token = sign({ sub: 'user-bearer', roles: ['admin'] });
    const res = await fetch(`${baseUrl}/api/quests/__test-protected`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 'user-bearer', roles: ['admin'] });
  });

  it('authenticates via sq_access cookie and enforces role policy (200 / 403)', async () => {
    const userToken = sign({ sub: 'user-1', roles: ['user'] });
    const ok = await fetch(`${baseUrl}/api/quests/__test-protected`, {
      headers: { Cookie: `sq_access=${userToken}` },
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ id: 'user-1', roles: ['user'] });

    const forbidden = await fetch(
      `${baseUrl}/api/quests/__test-protected/admin`,
      {
        headers: { Cookie: `sq_access=${userToken}` },
      },
    );
    expect(forbidden.status).toBe(403);
    expect(forbidden.headers.get('content-type')).toContain(
      'application/problem+json',
    );
  });

  it('rejects missing, forged, expired, wrong-iss/aud, sub-less and malformed-roles tokens with 401', async () => {
    const foreignKey = generateKeyPairSync('ml-dsa-44').privateKey;
    const rejectedHeaders: Record<string, string>[] = [
      {},
      { Cookie: `sq_access=${sign({ sub: 'u1' }, { key: foreignKey })}` },
      { Cookie: `sq_access=${sign({ sub: 'u1' }, { issuer: 'other-iss' })}` },
      { Cookie: `sq_access=${sign({ sub: 'u1' }, { audience: 'other-aud' })}` },
      {
        Cookie: `sq_access=${sign(
          { sub: 'u1' },
          { now: () => Date.now() - 20 * 60_000 },
        )}`,
      },
      { Cookie: `sq_access=${sign({ roles: ['user'] })}` },
      { Cookie: `sq_access=${sign({ sub: 'u1', roles: ['root'] })}` },
      { Cookie: `sq_access=${sign({ sub: 'u1', roles: 'admin' })}` },
      { Cookie: `sq_access=${sign({ sub: 'u1', roles: [42] })}` },
    ];

    for (const headers of rejectedHeaders) {
      const res = await fetch(`${baseUrl}/api/quests/__test-protected`, {
        headers,
      });
      expect(res.status).toBe(401);
      expect(res.headers.get('content-type')).toContain(
        'application/problem+json',
      );
    }
  });

  it('refetches JWKS automatically on key rotation (new kid) and accepts the rotated token (200)', async () => {
    const requestsBefore = jwksRequests;
    const pair2 = generateKeyPairSync('ml-dsa-44');
    jwksKeys = [...jwksKeys, toPublicJwk(pair2.publicKey, KID_2)];

    // Advance past JwksClient's 30s refetch cooldown without real sleeps (manifesto §7).
    const futureNow = Date.now() + 31_000;
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(futureNow);
    try {
      const rotatedToken = sign(
        { sub: 'user-rotated', roles: ['moderator'] },
        { key: pair2.privateKey, kid: KID_2, now: () => futureNow },
      );
      const res = await fetch(`${baseUrl}/api/quests/__test-protected`, {
        headers: { Authorization: `Bearer ${rotatedToken}` },
      });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        id: 'user-rotated',
        roles: ['moderator'],
      });
      expect(jwksRequests).toBeGreaterThan(requestsBefore);
    } finally {
      nowSpy.mockRestore();
    }
  });
});
