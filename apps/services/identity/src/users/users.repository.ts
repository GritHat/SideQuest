import { Injectable } from '@nestjs/common';
import type { Prisma, User as PrismaUser, UserStatus } from '@prisma/client';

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

    const user = await this.prisma.user.create({
      data: {
        username: normalizeUsername(username),
        email: normalizeEmail(email),
        passwordHash,
        emailVerified,
        role: 'USER',
      },
    });

    return toUser(user);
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

  /** Changes only the fields present in `changes`; `null` clears a personal detail. */
  async updateProfile(
    id: string,
    changes: { username?: string; firstName?: string | null; lastName?: string | null },
  ): Promise<User> {
    const user = await this.prisma.user.update({
      where: { id },
      data: {
        ...(changes.username !== undefined && { username: normalizeUsername(changes.username) }),
        ...(changes.firstName !== undefined && { firstName: changes.firstName }),
        ...(changes.lastName !== undefined && { lastName: changes.lastName }),
      },
    });
    return toUser(user);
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

  async updateStatus(id: string, status: UserStatus): Promise<User> {
    const user = await this.prisma.user.update({
      where: { id },
      data: { status },
    });
    return toUser(user);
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

  async deleteUserById(id: string): Promise<void> {
    if (!(await this.findById(id))) {
      throw new Error(`User with id ${id} not found`);
    }
    await this.prisma.user.delete({ where: { id } });
  }
}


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
