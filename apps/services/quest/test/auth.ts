import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  JwtSigner,
  type JwtClaims,
  type JwtSignerOptions,
} from '@nestjs/authentication';

export const ISSUER = 'sidequest-identity-test';
export const AUDIENCE = 'sidequest-api-test';

/** A stand-in for identity: an ML-DSA-44 key, its AKP JWKS served over HTTP, and a token signer. */
export class FakeIdentity {
  private constructor(
    private readonly server: Server,
    private readonly privateKey: KeyObject,
    private readonly kid: string,
  ) {}

  static async start(kid = 'test-key-1'): Promise<FakeIdentity> {
    const { privateKey, publicKey } = generateKeyPairSync('ml-dsa-44');
    const jwks = JSON.stringify({ keys: [publicJwk(publicKey, kid)] });
    const server = createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(jwks);
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    return new FakeIdentity(server, privateKey, kid);
  }

  get jwksUrl(): string {
    const { port } = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${port}/.well-known/jwks.json`;
  }

  /** A token as identity issues it (lowercase roles); `options` overrides the signer, `claims` the payload. */
  token(
    sub: string,
    options: Partial<JwtSignerOptions> = {},
    claims: JwtClaims = {},
  ): string {
    return new JwtSigner({
      key: this.privateKey,
      alg: 'ML-DSA-44',
      kid: this.kid,
      issuer: ISSUER,
      audience: AUDIENCE,
      ttl: '10m',
      ...options,
    }).sign({ sub, roles: ['user'], ...claims });
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}

/** A token for the right issuer and audience, signed with a key the JWKS does not publish. */
export function forgedToken(sub: string): string {
  const { privateKey } = generateKeyPairSync('ml-dsa-44');
  return new JwtSigner({
    key: privateKey,
    alg: 'ML-DSA-44',
    kid: 'test-key-1',
    issuer: ISSUER,
    audience: AUDIENCE,
  }).sign({ sub });
}

function publicJwk(key: KeyObject, kid: string) {
  return {
    ...key.export({ format: 'jwk' }),
    kid,
    use: 'sig',
    alg: 'ML-DSA-44',
  };
}
