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
      evidenceReview,
      xpAward,
    }: AttemptSaveOptions = {},
  ): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const existing = await tx.attempt.findUnique({
          where: { id: attempt.id },
          select: { id: true },
        });

        let version: number;
        if (existing === null) {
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
          // version counts saves: it orders this attempt's events for consumers.
          ({ version } = await tx.attempt.update({
            where: { id: attempt.id },
            data: {
              status: attempt.status,
              deadline: attempt.deadline,
              finishedAt: attempt.finishedAt,
              updatedAt: attempt.updatedAt,
              version: { increment: 1 },
              objectivesProgress: {
                update: attempt.objectivesProgress.map(
                  ({ objectiveId, status, completedAt }) => ({
                    where: {
                      attemptId_objectiveId: {
                        attemptId: attempt.id,
                        objectiveId,
                      },
                    },
                    data: { status, completedAt },
                  }),
                ),
              },
            },
            select: { version: true },
          }));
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
          const existingReview = await this.findEvidenceReviewByEvidenceId(
            evidenceReview.evidenceId,
          );
          if (existingReview !== null) {
            throw new EvidenceAlreadyReviewedError(evidenceReview.evidenceId);
          }
          await tx.evidenceReview.create({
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
          await tx.xpLedgerEntry.create({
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
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        if (evidenceReview !== undefined) {
          const existingReview = await this.findEvidenceReviewByEvidenceId(
            evidenceReview.evidenceId,
          );
          if (existingReview !== null) {
            throw new EvidenceAlreadyReviewedError(evidenceReview.evidenceId);
          }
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
    const row = await this.prisma.evidenceSubmission.findUnique({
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
    const row = await this.prisma.evidenceReview.findUnique({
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
