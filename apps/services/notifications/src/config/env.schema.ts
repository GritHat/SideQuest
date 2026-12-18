import { z } from 'zod';
import {
  jwtVerifierEnv,
  nodeEnv,
  optionalUrl,
  originList,
  trustProxy,
} from '@sidequest/service-kit';

export const envSchema = z.object({
  NODE_ENV: nodeEnv,
  PORT: z.coerce.number().int().positive().default(3002),
  DATABASE_URL: z.string().url(),
  ...jwtVerifierEnv,
  // JetStream with quest's events. Without it nothing is consumed: the events wait in the stream.
  NATS_URL: optionalUrl,
  TRUSTED_ORIGINS: originList('http://localhost:3002,http://localhost:5173'),
  TRUST_PROXY: trustProxy,
});

export type Env = z.infer<typeof envSchema>;
