import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../prisma/prisma.service.js';
import type {
  AcceptIdempotencyScope,
  AcceptIdempotencyStore,
} from '../application/attempt.repository.js';

@Injectable()
export class PrismaAcceptIdempotencyStore implements AcceptIdempotencyStore {
  constructor(private readonly prisma: PrismaService) {}

  async findAttemptId(scope: AcceptIdempotencyScope): Promise<string | null> {
    const row = await this.prisma.acceptIdempotencyKey.findUnique({
      where: {
        explorerId_missionId_key: {
          explorerId: scope.explorerId,
          missionId: scope.missionId,
          key: scope.key,
        },
      },
      select: { attemptId: true },
    });
    return row?.attemptId ?? null;
  }

  async save(scope: AcceptIdempotencyScope, attemptId: string): Promise<void> {
    // ON CONFLICT DO NOTHING: safe under concurrent retries and preserves the first attemptId.
    await this.prisma.acceptIdempotencyKey.createMany({
      data: [
        {
          explorerId: scope.explorerId,
          missionId: scope.missionId,
          key: scope.key,
          attemptId,
        },
      ],
      skipDuplicates: true,
    });
  }
}
