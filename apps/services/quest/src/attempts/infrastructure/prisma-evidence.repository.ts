import { Injectable } from '@nestjs/common';

import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type {
  EvidenceRepository,
  EvidenceStoragePort,
  EvidenceWithReview,
  FindMissionEvidencesOptions,
} from '../application/evidence.repository.js';
import type {
  EvidenceImageMimeType,
  EvidenceReview,
} from '../domain/evidence.js';

type EvidenceRow = Prisma.EvidenceModel & {
  review: Prisma.EvidenceReviewModel | null;
};

function toEvidenceWithReview(row: EvidenceRow): EvidenceWithReview {
  const review: EvidenceReview | null = row.review
    ? {
        id: row.review.id,
        evidenceId: row.review.evidenceId,
        reviewerId: row.review.reviewerId,
        decision: row.review.decision,
        feedback: row.review.feedback,
        reviewedAt: row.review.reviewedAt,
      }
    : null;

  return {
    evidence: {
      id: row.id,
      attemptId: row.attemptId,
      objectiveId: row.objectiveId,
      format: row.format,
      textContent: row.textContent,
      mimeType: row.mimeType as EvidenceImageMimeType | null,
      sizeBytes: row.sizeBytes,
      submittedAt: row.submittedAt,
    },
    review,
  };
}

@Injectable()
export class PrismaEvidenceRepository implements EvidenceRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(evidenceId: string): Promise<EvidenceWithReview | null> {
    const row = await this.prisma.evidence.findUnique({
      where: { id: evidenceId },
      include: { review: true },
    });
    if (row === null) {
      return null;
    }
    return toEvidenceWithReview(row);
  }

  async findByAttempt(attemptId: string): Promise<EvidenceWithReview[]> {
    const rows = await this.prisma.evidence.findMany({
      where: { attemptId },
      include: { review: true },
      orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toEvidenceWithReview);
  }

  async findByMission(
    missionId: string,
    options: FindMissionEvidencesOptions = {},
  ): Promise<EvidenceWithReview[]> {
    const rows = await this.prisma.evidence.findMany({
      where: {
        attempt: { missionId },
        ...(options.pendingOnly ? { review: { is: null } } : {}),
      },
      include: { review: true },
      orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toEvidenceWithReview);
  }
}

@Injectable()
export class PrismaEvidenceStorageAdapter implements EvidenceStoragePort {
  constructor(private readonly prisma: PrismaService) {}

  async readBlob(evidenceId: string): Promise<Uint8Array | null> {
    const row = await this.prisma.evidenceBlob.findUnique({
      where: { evidenceId },
      select: { data: true },
    });
    if (row === null) {
      return null;
    }
    return Uint8Array.from(row.data);
  }
}
