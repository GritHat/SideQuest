import { Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service.js';

export type UserStatus = 'ACTIVE' | 'SUSPENDED' | 'DISABLED';

/**
 * The `user_profiles` projection. Every write is an upsert guarded by the
 * field's version: applying an event twice, or an older one after a newer one,
 * changes nothing. Username and status have separate versions because a
 * status change may arrive before the registration that carries the username.
 */
@Injectable()
export class PrismaUserProfileRepository {
  constructor(private readonly prisma: PrismaService) {}

  async setUsername(
    userId: string,
    username: string,
    version: number,
    at: Date,
  ): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO "user_profiles" ("userId", "username", "usernameVersion", "updatedAt")
      VALUES (${userId}::uuid, ${username}, ${version}, ${at})
      ON CONFLICT ("userId") DO UPDATE
        SET "username" = EXCLUDED."username",
            "usernameVersion" = EXCLUDED."usernameVersion",
            "updatedAt" = EXCLUDED."updatedAt"
        WHERE "user_profiles"."usernameVersion" < EXCLUDED."usernameVersion"`;
  }

  async setStatus(
    userId: string,
    status: UserStatus,
    version: number,
    at: Date,
  ): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO "user_profiles" ("userId", "status", "statusVersion", "updatedAt")
      VALUES (${userId}::uuid, ${status}, ${version}, ${at})
      ON CONFLICT ("userId") DO UPDATE
        SET "status" = EXCLUDED."status",
            "statusVersion" = EXCLUDED."statusVersion",
            "updatedAt" = EXCLUDED."updatedAt"
        WHERE "user_profiles"."statusVersion" < EXCLUDED."statusVersion"`;
  }

  /**
   * Nicknames to show for `userIds`. `null` for a deleted account (RD-12: shown
   * as "utente eliminato") and for a user whose registration has not arrived yet.
   */
  async nicknames(
    userIds: readonly string[],
  ): Promise<Map<string, string | null>> {
    const unique = [...new Set(userIds)];
    const rows =
      unique.length === 0
        ? []
        : await this.prisma.userProfile.findMany({
            where: { userId: { in: unique } },
            select: { userId: true, username: true, status: true },
          });
    const found = new Map(
      rows.map((row) => [
        row.userId,
        row.status === 'DISABLED' ? null : row.username,
      ]),
    );
    return new Map(unique.map((id) => [id, found.get(id) ?? null]));
  }
}
