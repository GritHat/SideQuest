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
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().url(),
  ...jwtVerifierEnv,
  // JetStream for quest.* events (manifesto §3). Unset: events wait in the outbox.
  NATS_URL: optionalUrl,
  OUTBOX_RELAY_INTERVAL_MS: z.coerce.number().int().positive().default(1000),
  TRUSTED_ORIGINS: originList('http://localhost:3001,http://localhost:5173'),
  TRUST_PROXY: trustProxy,
});

export type Env = z.infer<typeof envSchema>;
