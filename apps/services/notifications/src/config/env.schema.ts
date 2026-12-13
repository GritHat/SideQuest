import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3002),
  DATABASE_URL: z.string().url(),
  // identity's public keys and the claims its access tokens must carry (manifesto §5).
  JWKS_URL: z.url(),
  JWT_ISSUER: z.string().min(1),
  JWT_AUDIENCE: z.string().min(1),
  // JetStream with quest's events. Without it nothing is consumed: the events wait in the stream.
  NATS_URL: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().url().optional(),
  ),
  TRUSTED_ORIGINS: z
    .string()
    .default('http://localhost:3002,http://localhost:5173')
    .transform((val) =>
      val
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  TRUST_PROXY: z
    .string()
    .default('false')
    .transform((val) => {
      const trimmed = val.trim().toLowerCase();
      if (trimmed === '' || trimmed === 'false') return false;
      if (trimmed === 'true') return true;
      return val
        .split(',')
        .map((proxy) => proxy.trim())
        .filter(Boolean);
    }),
});

export type Env = z.infer<typeof envSchema>;
