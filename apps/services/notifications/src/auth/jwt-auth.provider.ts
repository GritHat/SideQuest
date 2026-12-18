import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthenticationRegistry, type JwtClaims } from '@nestjs/authentication';
import {
  CookieJwtBearerProvider,
  identityTokenOptions,
} from '@sidequest/service-kit';

/** The caller, as the access token describes it. Users live in identity: nothing is loaded. */
export interface AuthUser {
  id: string;
  /** When the access token expires (`exp`): long-lived responses such as SSE end then. */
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
    super(identityTokenOptions(config, 'notifications'));
    registry.registerProvider(this);
  }

  protected validate({ sub, exp }: JwtClaims): AuthUser | null {
    if (!sub) return null;
    return exp === undefined
      ? { id: sub }
      : { id: sub, expiresAt: new Date(exp * 1000) };
  }
}
