import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../prisma/prisma.service.js';
import type {
  ReviewIdempotencyScope,
  ReviewIdempotencyStore,
} from '../application/attempt.repository.js';

@Injectable()
export class PrismaReviewIdempotencyStore implements ReviewIdempotencyStore {
  constructor(private readonly prisma: PrismaService) {}

  async findAttemptId(scope: ReviewIdempotencyScope): Promise<string | null> {
    const row = await this.prisma.reviewIdempotencyKey.findUnique({
      where: {
        reviewerId_evidenceId_key: {
          reviewerId: scope.reviewerId,
          evidenceId: scope.evidenceId,
          key: scope.key,
        },
      },
      select: { attemptId: true },
    });
    return row?.attemptId ?? null;
  }
}
