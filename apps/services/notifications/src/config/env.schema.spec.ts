import { envSchema } from './env.schema.js';

const base = {
  DATABASE_URL:
    'postgresql://notifications:notifications@localhost:5433/notifications',
  JWKS_URL: 'http://localhost:3000/.well-known/jwks.json',
  JWT_ISSUER: 'sidequest-identity',
  JWT_AUDIENCE: 'sidequest-api',
};

describe('envSchema', () => {
  it('applies the documented defaults', () => {
    expect(envSchema.parse(base)).toEqual({
      NODE_ENV: 'development',
      PORT: 3002,
      ...base,
      TRUSTED_ORIGINS: ['http://localhost:3002', 'http://localhost:5173'],
      TRUST_PROXY: false,
    });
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

  it('requires the JWKS URL, issuer and audience of identity tokens', () => {
    for (const key of ['JWKS_URL', 'JWT_ISSUER', 'JWT_AUDIENCE'] as const) {
      const { [key]: _omitted, ...rest } = base;
      expect(envSchema.safeParse(rest).success).toBe(false);
    }
    expect(
      envSchema.safeParse({ ...base, JWKS_URL: 'not-a-url' }).success,
    ).toBe(false);
  });
});
