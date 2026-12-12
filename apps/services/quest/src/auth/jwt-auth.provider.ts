import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import type { Request } from 'express';
import { z } from 'zod';
import {
  ACTOR_ROLES,
  type ActorRole,
} from '../missions/domain/mission.types.js';

const accessTokenClaimsSchema = z.object({
  sub: z.string().min(1),
  roles: z.array(z.enum(ACTOR_ROLES)).default([]),
  exp: z.number().optional(),
});

/** The caller, as the access token describes it. Users live in identity: nothing is loaded. */
export interface AuthUser {
  id: string;
  roles: ActorRole[];
  /** When the access token expires (`exp`): long-lived responses end then. */
  expiresAt?: Date;
}

/**
 * Verifies identity's access tokens locally with its JWKS (manifesto §3, §5):
 * ML-DSA-44 only, `iss` and `aud` required, keys cached and refetched on an unknown `kid`.
 * A suspended or deleted account keeps a valid token until it expires (≤ 10 minutes),
 * the accepted limit of §5.
 */
@Injectable()
export class JwtAuth extends JwtBearerProvider<AuthUser> {
  constructor(config: ConfigService, registry: AuthenticationRegistry) {
    super({
      realm: 'quest',
      jwks: config.getOrThrow<string>('JWKS_URL'),
      issuer: config.getOrThrow<string>('JWT_ISSUER'),
      audience: config.getOrThrow<string>('JWT_AUDIENCE'),
      algorithms: ['ML-DSA-44'],
    });
    registry.registerProvider(this);
  }

  /** The SPA sends the token as the `sq_access` cookie (Path=/api); an Authorization header wins. */
  override authenticate(context: ExecutionContext) {
    if (context.getType() === 'http') {
      const req = context.switchToHttp().getRequest<Request>();
      if (!req.headers.authorization) {
        const token = readCookie(req.headers.cookie, 'sq_access');
        if (token) {
          req.headers.authorization = `Bearer ${token}`;
        }
      }
    }
    return super.authenticate(context);
  }

  protected validate(claims: JwtClaims): AuthUser | null {
    const parsed = accessTokenClaimsSchema.safeParse(claims);
    if (!parsed.success) return null;
    const { sub, roles, exp } = parsed.data;
    return exp === undefined
      ? { id: sub, roles }
      : { id: sub, roles, expiresAt: new Date(exp * 1000) };
  }
}

export function readCookie(
  header: string | undefined,
  name: string,
): string | undefined {
  if (!header) return undefined;
  const prefix = `${name}=`;
  for (const part of header.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      try {
        return decodeURIComponent(trimmed.slice(prefix.length));
      } catch {
        return undefined; // malformed encoding: no token (401), not a 500
      }
    }
  }
  return undefined;
}
