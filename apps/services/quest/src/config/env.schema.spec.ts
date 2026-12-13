import { envSchema } from './env.schema.js';

const base = {
  DATABASE_URL: 'postgresql://quest:quest@localhost:5433/quest',
  JWKS_URL: 'http://localhost:3000/.well-known/jwks.json',
  JWT_ISSUER: 'sidequest-identity',
  JWT_AUDIENCE: 'sidequest-api',
};

describe('envSchema', () => {
  it('applies the documented defaults', () => {
    expect(envSchema.parse(base)).toEqual({
      NODE_ENV: 'development',
      PORT: 3001,
      DATABASE_URL: base.DATABASE_URL,
      JWKS_URL: base.JWKS_URL,
      JWT_ISSUER: base.JWT_ISSUER,
      JWT_AUDIENCE: base.JWT_AUDIENCE,
      TRUSTED_ORIGINS: ['http://localhost:3001', 'http://localhost:5173'],
      TRUST_PROXY: false,
      OUTBOX_RELAY_INTERVAL_MS: 1000,
    });
  });

  it('treats an empty NATS_URL as unset and validates the relay interval', () => {
    expect(envSchema.parse({ ...base, NATS_URL: '' }).NATS_URL).toBeUndefined();
    expect(
      envSchema.parse({
        ...base,
        NATS_URL: 'nats://localhost:4222',
        OUTBOX_RELAY_INTERVAL_MS: '250',
      }),
    ).toMatchObject({
      NATS_URL: 'nats://localhost:4222',
      OUTBOX_RELAY_INTERVAL_MS: 250,
    });
    expect(() => envSchema.parse({ ...base, NATS_URL: 'not a url' })).toThrow();
    expect(() =>
      envSchema.parse({ ...base, OUTBOX_RELAY_INTERVAL_MS: '0' }),
    ).toThrow();
  });

  it('parses TRUSTED_ORIGINS and TRUST_PROXY lists and booleans', () => {
    expect(
      envSchema.parse({
        ...base,
        TRUSTED_ORIGINS: 'http://a.test, http://b.test',
        TRUST_PROXY: '10.0.0.1, 10.0.0.2',
      }),
    ).toMatchObject({
      TRUSTED_ORIGINS: ['http://a.test', 'http://b.test'],
      TRUST_PROXY: ['10.0.0.1', '10.0.0.2'],
    });

    expect(envSchema.parse({ ...base, TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(
      true,
    );
    expect(envSchema.parse({ ...base, TRUST_PROXY: 'false' }).TRUST_PROXY).toBe(
      false,
    );
  });

  it('rejects missing or malformed DATABASE_URL and invalid PORT', () => {
    expect(envSchema.safeParse({}).success).toBe(false);
    expect(envSchema.safeParse({ DATABASE_URL: 'not-a-url' }).success).toBe(
      false,
    );
    expect(envSchema.safeParse({ ...base, PORT: '0' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, PORT: '-1' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, PORT: '3.14' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, PORT: 'abc' }).success).toBe(false);
  });

  it('rejects missing or malformed JWT verification config', () => {
    expect(
      envSchema.safeParse({ ...base, JWKS_URL: 'not-a-url' }).success,
    ).toBe(false);
    expect(envSchema.safeParse({ ...base, JWT_ISSUER: '' }).success).toBe(
      false,
    );
    expect(envSchema.safeParse({ ...base, JWT_AUDIENCE: '' }).success).toBe(
      false,
    );
  });
});
