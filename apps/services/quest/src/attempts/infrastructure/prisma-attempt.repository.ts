import { Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AttemptRepository } from '../application/attempt.repository.js';
import { AttemptAlreadyExistsError } from '../domain/attempt.errors.js';
import type { Attempt } from '../domain/attempt.js';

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

  async save(attempt: Attempt): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const doesAttemptAlreadyExists = await tx.attempt.findUnique({
          where: { id: attempt.id },
          select: { id: true },
        });

        if (doesAttemptAlreadyExists === null) {
          await tx.attempt.create({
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
          });
          await tx.mission.update({
            where: { id: attempt.missionId },
            data: { attemptsCount: { increment: 1 } },
          });
        } else {
          await tx.attempt.update({
            where: { id: attempt.id },
            data: {
              status: attempt.status,
              deadline: attempt.deadline,
              finishedAt: attempt.finishedAt,
              updatedAt: attempt.updatedAt,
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
          });
        }
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        //Unique constraint violation, this is needed if the user sends two concurrent request on the same mission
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
