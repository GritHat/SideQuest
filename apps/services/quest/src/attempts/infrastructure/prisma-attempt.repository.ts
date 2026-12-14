import { Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { toOutboxRow } from '../../events/outbox-message.js';
import type {
  AttemptRepository,
  AttemptSaveOptions,
} from '../application/attempt.repository.js';
import { AttemptAlreadyExistsError } from '../domain/attempt.errors.js';
import type { Attempt } from '../domain/attempt.js';
import { EvidenceAlreadyReviewedError } from '../domain/evidence.errors.js';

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

  async findOverdueInProgress(now: Date): Promise<Attempt[]> {
    const rows = await this.prisma.attempt.findMany({
      where: {
        status: 'IN_PROGRESS',
        deadline: { not: null, lte: now },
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
    { events = [], idempotency, evidence, review }: AttemptSaveOptions = {},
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

        if (evidence !== undefined) {
          await tx.evidence.create({
            data: {
              id: evidence.record.id,
              attemptId: evidence.record.attemptId,
              objectiveId: evidence.record.objectiveId,
              format: evidence.record.format,
              textContent: evidence.record.textContent,
              mimeType: evidence.record.mimeType,
              sizeBytes: evidence.record.sizeBytes,
              submittedAt: evidence.record.submittedAt,
              ...(evidence.blob !== null
                ? {
                    blob: {
                      create: { data: Uint8Array.from(evidence.blob) },
                    },
                  }
                : {}),
            },
          });
        }

        if (review !== undefined) {
          await tx.evidenceReview.create({
            data: {
              id: review.id,
              evidenceId: review.evidenceId,
              reviewerId: review.reviewerId,
              decision: review.decision,
              feedback: review.feedback,
              reviewedAt: review.reviewedAt,
            },
          });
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
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        if (review !== undefined) {
          throw new EvidenceAlreadyReviewedError(review.evidenceId);
        }
        // Two concurrent acceptances of the same mission by the same explorer:
        // the unique (mission_id, explorer_id) lets one through (A-02).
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
}
