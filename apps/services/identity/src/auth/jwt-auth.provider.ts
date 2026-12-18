import { Injectable } from '@nestjs/common';
import { AuthenticationRegistry, type JwtClaims } from '@nestjs/authentication';
import { CookieJwtBearerProvider } from '@sidequest/service-kit';
import type { User } from '../users/user.js';
import { UsersRepository } from '../users/users.repository.js';

@Injectable()
export class JwtAuth extends CookieJwtBearerProvider<User> {
  constructor(
    private readonly usersRepository: UsersRepository,
    registry: AuthenticationRegistry,
  ) {
    super({ realm: 'identity' });
    registry.registerProvider(this);
  }

  async validate({ sub }: JwtClaims) {
    if (!sub) return null;
    const user = await this.usersRepository.findById(sub);
    return user?.status === 'ACTIVE' ? user : null;
  }
}
