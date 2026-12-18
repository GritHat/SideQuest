import { z } from 'zod';
import {
  nodeEnv,
  optionalUrl,
  originList,
  trustProxy,
} from '@sidequest/service-kit';

export const envSchema = z.object({
  NODE_ENV: nodeEnv,
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().url(),
  JWT_PRIVATE_KEY_FILE: z.string().min(1).default('keys/private.pem'),
  JWT_KEY_ID: z.string().min(1),
  JWT_ISSUER: z.string().min(1),
  JWT_AUDIENCE: z.string().min(1),
  TRUSTED_ORIGINS: originList('http://localhost:3000'),
  // Page that receives ?token=… and POSTs it to /api/identity/email/verify (the SPA route).
  EMAIL_VERIFICATION_URL: z
    .string()
    .url()
    .default('http://localhost:5173/verify-email'),
  // Page that receives ?token=… and POSTs it to /api/identity/password/reset (the SPA route).
  PASSWORD_RESET_URL: z
    .string()
    .url()
    .default('http://localhost:5173/reset-password'),
  // Without SMTP_URL, emails are written to the log: the demo needs no external service.
  SMTP_URL: optionalUrl,
  MAIL_FROM: z.string().min(1).default('SideQuest <no-reply@sidequest.local>'),
  // JetStream for identity.user.* events. Without it the events wait in the outbox table.
  NATS_URL: optionalUrl,
  OUTBOX_RELAY_INTERVAL_MS: z.coerce.number().int().positive().default(1000),
  TRUST_PROXY: trustProxy,
});
