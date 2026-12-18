import { z } from 'zod';

/** Env fields that every service reads the same way: spread them into its schema. */

export const nodeEnv = z
  .enum(['development', 'production', 'test'])
  .default('development');

/** An optional URL where an empty value means unset (e.g. `NATS_URL=` in .env). */
export const optionalUrl = z.preprocess(
  (v) => (v === '' ? undefined : v),
  z.string().url().optional(),
);

/** Comma-separated origins, e.g. TRUSTED_ORIGINS. */
export const originList = (defaults: string) =>
  z
    .string()
    .default(defaults)
    .transform((val) =>
      val
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    );

/** Express `trust proxy`: `false`, `true` or a comma-separated list of proxies. */
export const trustProxy = z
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
  });

/** identity's public keys and the claims its access tokens must carry (manifesto §5). */
export const jwtVerifierEnv = {
  JWKS_URL: z.url(),
  JWT_ISSUER: z.string().min(1),
  JWT_AUDIENCE: z.string().min(1),
};
