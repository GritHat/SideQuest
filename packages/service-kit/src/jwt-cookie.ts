import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  JwtBearerProvider,
  type JwtBearerProviderOptions,
} from '@nestjs/authentication';
import type { Request } from 'express';

/** The cookie that carries the access token for the SPA (Path=/api). */
export const ACCESS_TOKEN_COOKIE = 'sq_access';

/**
 * A JWT bearer provider that also reads the token from the `sq_access` cookie,
 * sent by the SPA; an Authorization header wins.
 */
export abstract class CookieJwtBearerProvider<
  TUser,
> extends JwtBearerProvider<TUser> {
  override authenticate(context: ExecutionContext) {
    if (context.getType() === 'http') {
      const req = context.switchToHttp().getRequest<Request>();
      if (!req.headers.authorization) {
        const token = readCookie(req.headers.cookie, ACCESS_TOKEN_COOKIE);
        if (token) {
          req.headers.authorization = `Bearer ${token}`;
        }
      }
    }
    return super.authenticate(context);
  }
}

/**
 * How a service verifies identity's access tokens locally with its JWKS
 * (manifesto §3, §5): ML-DSA-44 only, `iss` and `aud` required, keys cached and
 * refetched on an unknown `kid`.
 */
export function identityTokenOptions(
  config: ConfigService,
  realm: string,
): JwtBearerProviderOptions {
  return {
    realm,
    jwks: config.getOrThrow<string>('JWKS_URL'),
    issuer: config.getOrThrow<string>('JWT_ISSUER'),
    audience: config.getOrThrow<string>('JWT_AUDIENCE'),
    algorithms: ['ML-DSA-44'],
  };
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
