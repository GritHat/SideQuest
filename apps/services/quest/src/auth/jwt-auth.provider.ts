import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthenticationRegistry, type JwtClaims } from '@nestjs/authentication';
import {
  CookieJwtBearerProvider,
  identityTokenOptions,
} from '@sidequest/service-kit';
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
export class JwtAuth extends CookieJwtBearerProvider<AuthUser> {
  constructor(config: ConfigService, registry: AuthenticationRegistry) {
    super(identityTokenOptions(config, 'quest'));
    registry.registerProvider(this);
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
