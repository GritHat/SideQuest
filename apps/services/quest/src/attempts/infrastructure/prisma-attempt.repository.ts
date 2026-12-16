import { Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { toOutboxRow } from '../../events/outbox-message.js';
import type {
  AttemptListQuery,
  AttemptPage,
  AttemptRepository,
  AttemptSaveOptions,
} from '../application/attempt.repository.js';
import {
  AttemptAlreadyExistsError,
  AttemptConcurrentModificationError,
  EvidenceAlreadyReviewedError,
} from '../domain/attempt.errors.js';
import type { Attempt } from '../domain/attempt.js';
import type {
  EvidenceReview,
  EvidenceSubmission,
} from '../domain/attempt.types.js';

type AttemptRow = Prisma.AttemptModel & {
  objectivesProgress: Prisma.AttemptObjectiveProgressModel[];
};

function toDomain(row: AttemptRow): Attempt {
  return {
    id: row.id,
    missionId: row.missionId,
    explorerId: row.explorerId,
    status: row.status,
    acceptedAt: row.acceptedAt,
    deadline: row.deadline,
    finishedAt: row.finishedAt,
    updatedAt: row.updatedAt,
    version: row.version,
    objectivesProgress: row.objectivesProgress.map((progressRow) => ({
      objectiveId: progressRow.objectiveId,
      status: progressRow.status,
      completedAt: progressRow.completedAt,
    })),
  };
}

@Injectable()
export class PrismaAttemptRepository implements AttemptRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<Attempt | null> {
    const row = await this.prisma.attempt.findUnique({
      where: { id },
      include: {
        objectivesProgress: {
          orderBy: { objective: { order: 'asc' } },
        },
      },
    });
    if (row === null) {
      return null;
    }
    return toDomain(row);
  }

  async findByMissionAndExplorer(
    missionId: string,
    explorerId: string,
  ): Promise<Attempt | null> {
    const row = await this.prisma.attempt.findUnique({
      where: { missionId_explorerId: { missionId, explorerId } },
      include: {
        objectivesProgress: {
          orderBy: { objective: { order: 'asc' } },
        },
      },
    });
    if (row === null) {
      return null;
    }
    return toDomain(row);
  }

  async findByExplorer(
    explorerId: string,
    query: AttemptListQuery,
  ): Promise<AttemptPage> {
    const where: Prisma.AttemptWhereInput = {
      explorerId,
      ...(query.status !== undefined ? { status: query.status } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.attempt.findMany({
        where,
        include: {
          objectivesProgress: {
            orderBy: { objective: { order: 'asc' } },
          },
        },
        orderBy: [{ acceptedAt: 'desc' }, { id: 'desc' }],
        take: query.limit,
        skip: query.offset,
      }),
      this.prisma.attempt.count({ where }),
    ]);
    return { items: rows.map(toDomain), total };
  }

  async findOverdueInProgress(
    now: Date,
    explorerId?: string,
  ): Promise<Attempt[]> {
    const rows = await this.prisma.attempt.findMany({
      where: {
        status: 'IN_PROGRESS',
        deadline: { not: null, lte: now },
        ...(explorerId !== undefined ? { explorerId } : {}),
      },
      include: {
        objectivesProgress: {
          orderBy: { objective: { order: 'asc' } },
        },
      },
    });
    return rows.map(toDomain);
  }

  async save(
    attempt: Attempt,
    {
      events = [],
      idempotency,
      reviewIdempotency,
      evidenceReview,
      xpAward,
    }: AttemptSaveOptions = {},
  ): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const existing = await tx.attempt.findUnique({
          where: { id: attempt.id },
          select: { version: true },
        });

        let version: number;
        if (existing === null) {
          if (attempt.version !== 0) {
            // The caller mutated a loaded aggregate that was deleted meanwhile.
            throw new AttemptConcurrentModificationError(attempt.id);
          }
          ({ version } = await tx.attempt.create({
            data: {
              id: attempt.id,
              missionId: attempt.missionId,
              explorerId: attempt.explorerId,
              acceptedAt: attempt.acceptedAt,
              status: attempt.status,
              deadline: attempt.deadline,
              finishedAt: attempt.finishedAt,
              updatedAt: attempt.updatedAt,
              objectivesProgress: {
                create: attempt.objectivesProgress.map(
                  ({ objectiveId, status, completedAt }) => ({
                    objectiveId,
                    status,
                    completedAt,
                  }),
                ),
              },
            },
            select: { version: true },
          }));
          await tx.mission.update({
            where: { id: attempt.missionId },
            data: { attemptsCount: { increment: 1 } },
          });
          if (idempotency !== undefined) {
            // ON CONFLICT DO NOTHING: a key already recorded keeps its first attempt.
            await tx.acceptIdempotencyKey.createMany({
              data: [
                {
                  explorerId: idempotency.explorerId,
                  missionId: idempotency.missionId,
                  key: idempotency.key,
                  attemptId: attempt.id,
                },
              ],
              skipDuplicates: true,
            });
          }
        } else {
          // Optimistic concurrency (ADR-06): the conditional UPDATE re-checks
          // `version` under the row lock, so a save that raced with another
          // one (a second review, an abandon) matches 0 rows instead of
          // silently overwriting the winner's progress.
          const updated = await tx.attempt.updateMany({
            where: { id: attempt.id, version: attempt.version },
            data: {
              status: attempt.status,
              deadline: attempt.deadline,
              finishedAt: attempt.finishedAt,
              updatedAt: attempt.updatedAt,
              version: { increment: 1 },
            },
          });
          if (updated.count === 0) {
            throw new AttemptConcurrentModificationError(attempt.id);
          }
          // `version` orders this attempt's events for consumers.
          version = attempt.version + 1;
          for (const progress of attempt.objectivesProgress) {
            await tx.attemptObjectiveProgress.update({
              where: {
                attemptId_objectiveId: {
                  attemptId: attempt.id,
                  objectiveId: progress.objectiveId,
                },
              },
              data: { status: progress.status, completedAt: progress.completedAt },
            });
          }
        }

        // Same transaction as the change (manifesto §3). A payload that breaks its
        // contract throws here and rolls the whole save back.
        if (events.length > 0) {
          await tx.outboxEvent.createMany({
            data: events.map((event) =>
              toOutboxRow(event, attempt.id, version),
            ),
          });
        }

        if (evidenceReview !== undefined) {
          // Checked inside the transaction: no TOCTOU window between the read
          // and the insert (RNF-07); the unique index stays the last guard.
          const existingReview = await tx.review.findUnique({
            where: { evidenceId: evidenceReview.evidenceId },
            select: { id: true },
          });
          if (existingReview !== null) {
            throw new EvidenceAlreadyReviewedError(evidenceReview.evidenceId);
          }
          await tx.review.create({
            data: {
              id: evidenceReview.id,
              evidenceId: evidenceReview.evidenceId,
              attemptId: evidenceReview.attemptId,
              objectiveId: evidenceReview.objectiveId,
              reviewerId: evidenceReview.reviewerId,
              decision: evidenceReview.decision,
              feedback: evidenceReview.feedback,
              reviewedAt: evidenceReview.reviewedAt,
            },
          });
        }

        if (xpAward !== undefined) {
          await tx.xpAward.create({
            data: {
              id: xpAward.id,
              attemptId: xpAward.attemptId,
              missionId: xpAward.missionId,
              explorerId: xpAward.explorerId,
              xp: xpAward.xp,
              awardedAt: xpAward.awardedAt,
            },
          });
        }

        if (reviewIdempotency !== undefined) {
          // ON CONFLICT DO NOTHING: a key already recorded keeps its first review.
          await tx.reviewIdempotencyKey.createMany({
            data: [
              {
                reviewerId: reviewIdempotency.reviewerId,
                evidenceId: reviewIdempotency.evidenceId,
                key: reviewIdempotency.key,
                attemptId: attempt.id,
              },
            ],
            skipDuplicates: true,
          });
        }
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const target = error.meta?.target;
        const constraint = Array.isArray(target)
          ? target.map(String).join(',')
          : typeof target === 'string'
            ? target
            : '';
        if (constraint.includes('reviews_evidence_id_key')) {
          throw new EvidenceAlreadyReviewedError(
            evidenceReview?.evidenceId ?? 'unknown',
          );
        }
        if (constraint.includes('xp_awards_attempt_id_key')) {
          // The attempt already succeeded: this save raced with the winner.
          throw new AttemptConcurrentModificationError(attempt.id);
        }

        // Concurrent acceptance of the same mission/explorer (A-02).
        const winner = await this.findByMissionAndExplorer(
          attempt.missionId,
          attempt.explorerId,
        );
        if (winner !== null) {
          throw new AttemptAlreadyExistsError(
            winner.missionId,
            winner.id,
            winner.acceptedAt,
          );
        }
      }
      throw error;
    }
  }

  async findEvidenceById(id: string): Promise<EvidenceSubmission | null> {
    const row = await this.prisma.evidence.findUnique({
      where: { id },
    });
    if (row === null) return null;
    return {
      id: row.id,
      attemptId: row.attemptId,
      objectiveId: row.objectiveId,
      submittedAt: row.submittedAt,
    };
  }

  async findEvidenceReviewByEvidenceId(
    evidenceId: string,
  ): Promise<EvidenceReview | null> {
    const row = await this.prisma.review.findUnique({
      where: { evidenceId },
    });
    if (row === null) return null;
    return {
      id: row.id,
      evidenceId: row.evidenceId,
      attemptId: row.attemptId,
      objectiveId: row.objectiveId,
      reviewerId: row.reviewerId,
      decision: row.decision,
      feedback: row.feedback,
      reviewedAt: row.reviewedAt,
    };
  }
}
