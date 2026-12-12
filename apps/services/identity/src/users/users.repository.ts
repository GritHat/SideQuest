import { Injectable } from '@nestjs/common';
import type { Prisma, User as PrismaUser, UserStatus } from '@prisma/client';

import {
  identityUserProfileChangedV1,
  identityUserRegisteredV1,
  identityUserStatusChangedV1,
} from '@sidequest/contracts';

import { toOutboxRow } from '../events/outbox-event.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Role, User } from './user.js';

@Injectable()
export class UsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    email: string,
    {
      username,
      passwordHash = null,
      emailVerified = false,
    }: { username?: string; passwordHash?: string | null; emailVerified?: boolean } = {},
  ): Promise<User> {
    if (!username) {
      throw new Error('Username is required');
    }

    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          username: normalizeUsername(username),
          email: normalizeEmail(email),
          passwordHash,
          emailVerified,
          role: 'USER',
        },
      });
      await tx.outboxEvent.create({
        data: toOutboxRow(identityUserRegisteredV1, {
          aggregateId: user.id,
          aggregateVersion: user.version,
          occurredAt: user.createdAt,
          payload: { userId: user.id, username: user.username, registeredAt: user.createdAt.toISOString() },
        }),
      });
      return toUser(user);
    });
  }

  async findById(id: string): Promise<User | null> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    return user ? toUser(user) : null;
  }

  async findByUsername(username: string): Promise<User | null> {
    const user = await this.prisma.user.findUnique({
      where: { username: normalizeUsername(username) },
    });

    return user ? toUser(user) : null;
  }

  async findByEmail(email: string): Promise<User | null> {
    const user = await this.prisma.user.findUnique({
      where: { email: normalizeEmail(email) },
    });

    return user ? toUser(user) : null;
  }

  /** For password sign-in only. */
  async findCredentialsByEmail(email: string): Promise<{ user: User; passwordHash: string | null } | null> {
    const user = await this.prisma.user.findUnique({ where: { email: normalizeEmail(email) } });
    if (!user) {
      return null;
    }

    return {
      user: toUser(user),
      passwordHash: user.passwordHash,
    };
  }

  async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.prisma.user.update({
      where: { id },
      data: { passwordHash },
    });
  }

  /**
   * Changes only the fields present in `changes`; `null` clears a personal detail.
   * A new nickname is public, so it emits `identity.user.profile-changed`; first and
   * last name are private (RNF-05) and never leave the service.
   */
  async updateProfile(
    id: string,
    changes: { username?: string; firstName?: string | null; lastName?: string | null },
  ): Promise<User> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.user.findUniqueOrThrow({ where: { id } });
      const username = changes.username === undefined ? undefined : normalizeUsername(changes.username);
      const renamed = username !== undefined && username !== current.username;
      const user = await tx.user.update({
        where: { id },
        data: {
          ...(renamed && { username, version: { increment: 1 } }),
          ...(changes.firstName !== undefined && { firstName: changes.firstName }),
          ...(changes.lastName !== undefined && { lastName: changes.lastName }),
        },
      });
      if (renamed) {
        await tx.outboxEvent.create({
          data: toOutboxRow(identityUserProfileChangedV1, {
            aggregateId: user.id,
            aggregateVersion: user.version,
            occurredAt: user.updatedAt,
            payload: { userId: user.id, username: user.username, changedAt: user.updatedAt.toISOString() },
          }),
        });
      }
      return toUser(user);
    });
  }

  /** Newest first. `q` matches part of the nickname or of the email, case-insensitive. */
  async search(filters: {
    q?: string;
    role?: Role;
    status?: UserStatus;
    limit: number;
    offset: number;
  }): Promise<{ items: User[]; total: number }> {
    const where: Prisma.UserWhereInput = {
      ...(filters.q && {
        OR: [
          { username: { contains: filters.q, mode: 'insensitive' } },
          { email: { contains: filters.q, mode: 'insensitive' } },
        ],
      }),
      ...(filters.role && { role: toPrismaRole(filters.role) }),
      ...(filters.status && { status: filters.status }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: filters.limit,
        skip: filters.offset,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items: rows.map(toUser), total };
  }

  async updateRole(id: string, role: Role): Promise<User> {
    const user = await this.prisma.user.update({ where: { id }, data: { role: toPrismaRole(role) } });
    return toUser(user);
  }

  /** Emits `identity.user.status-changed` when the status actually changes. */
  async updateStatus(id: string, status: UserStatus): Promise<User> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.user.findUniqueOrThrow({ where: { id } });
      if (current.status === status) {
        return toUser(current);
      }
      const user = await tx.user.update({
        where: { id },
        data: { status, version: { increment: 1 } },
      });
      await tx.outboxEvent.create({ data: statusChanged(user.id, user.version, status, user.updatedAt) });
      return toUser(user);
    });
  }

  async updateEmail(id: string, email: string): Promise<User | null> {
    const user = await this.prisma.user.update({
      where: { id },
      data: {
        email: normalizeEmail(email),
        emailVerified: false,
      },
    });

    return toUser(user);
  }

  /**
   * Marks the address verified only if it is still the user's current email,
   * in one conditional write: a link sent to an old address verifies nothing.
   */
  async markEmailVerified(id: string, email: string): Promise<boolean> {
    const { count } = await this.prisma.user.updateMany({
      where: { id, email: normalizeEmail(email) },
      data: { emailVerified: true },
    });
    return count === 1;
  }

  /**
   * Deletes the account (UC-01.6) and tells the other services with
   * `identity.user.status-changed` → `DISABLED`: the catalog has no deletion event,
   * and for consumers a disabled account is gone (RD-12: anonymise its content,
   * withdraw its missions, abandon its attempts, drop it from the leaderboards).
   */
  async deleteUserById(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id } });
      if (!user) {
        throw new Error(`User with id ${id} not found`);
      }
      await tx.user.delete({ where: { id } });
      await tx.outboxEvent.create({ data: statusChanged(user.id, user.version + 1, 'DISABLED', new Date()) });
    });
  }
}


const statusChanged = (userId: string, version: number, status: UserStatus, at: Date) =>
  toOutboxRow(identityUserStatusChangedV1, {
    aggregateId: userId,
    aggregateVersion: version,
    occurredAt: at,
    payload: { userId, status, changedAt: at.toISOString() },
  });

const toPrismaRole = (role: Role) => role.toUpperCase() as PrismaUser['role'];
const normalizeEmail = (email: string) => email.trim().normalize('NFC').toLowerCase();
const normalizeUsername = (username: string) => username.trim();

const toUser = ({ id, username, email, firstName, lastName, emailVerified, status, role }: PrismaUser): User => ({
  id,
  username,
  email,
  firstName,
  lastName,
  emailVerified,
  status,
  roles: [role.toLowerCase() as User['roles'][number]],
});
