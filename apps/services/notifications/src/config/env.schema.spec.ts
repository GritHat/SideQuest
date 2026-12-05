import { envSchema } from './env.schema.js';

const base = {
  DATABASE_URL:
    'postgresql://notifications:notifications@localhost:5433/notifications',
};

describe('envSchema', () => {
  it('applies the documented defaults', () => {
    expect(envSchema.parse(base)).toEqual({
      NODE_ENV: 'development',
      PORT: 3002,
      DATABASE_URL: base.DATABASE_URL,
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
});
