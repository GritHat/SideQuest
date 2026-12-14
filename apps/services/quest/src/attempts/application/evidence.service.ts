import { Inject, Injectable } from '@nestjs/common';

import { CLOCK, type Clock } from '../../common/clock.js';
import { ID_GENERATOR, type IdGenerator } from '../../common/id-generator.js';
import type { OutboxMessage } from '../../events/outbox-message.js';
import type { Mission } from '../../missions/domain/mission.js';
import type { ActorRole } from '../../missions/domain/mission.types.js';
import {
  AttemptNotFoundError,
  ForbiddenAttemptActionError,
  MissionUnavailableError,
} from '../domain/attempt.errors.js';
import type { Attempt } from '../domain/attempt.js';
import { reconcileAttemptExpiration } from '../domain/attempt.lifecycle.js';
import { isFinalAttemptStatus } from '../domain/attempt.types.js';
import { EvidenceNotFoundError } from '../domain/evidence.errors.js';
import type {
  EvidenceDecision,
  EvidenceImageMimeType,
  SubmitEvidencePayload,
} from '../domain/evidence.js';
import {
  assertCanReadEvidenceBlob,
  assertCanReviewMissionEvidence,
  completeObjective as completeObjectiveDomain,
  reviewEvidence as reviewEvidenceDomain,
  submitEvidence as submitEvidenceDomain,
} from '../domain/evidence.lifecycle.js';
import {
  toMissionParticipantView,
  type MissionParticipantView,
} from '../schemas/attempt.schemas.js';
import {
  toEvidenceView,
  type EvidenceView,
} from '../schemas/evidence.schemas.js';
import { attemptFinished, evidenceReviewed } from './attempt-events.js';
import {
  ATTEMPT_MISSION_READER,
  ATTEMPT_REPOSITORY,
  type AttemptMissionReader,
  type AttemptRepository,
} from './attempt.repository.js';
import {
  EVIDENCE_REPOSITORY,
  EVIDENCE_STORAGE_PORT,
  type EvidenceRepository,
  type EvidenceStoragePort,
} from './evidence.repository.js';

export interface CompleteObjectiveCommand {
  readonly attemptId: string;
  readonly objectiveId: string;
  readonly actorId: string;
}

export interface SubmitEvidenceCommand {
  readonly attemptId: string;
  readonly objectiveId: string;
  readonly actorId: string;
  readonly payload: SubmitEvidencePayload;
}

export interface ReviewEvidenceCommand {
  readonly evidenceId: string;
  readonly reviewerId: string;
  readonly reviewerRoles: readonly ActorRole[];
  readonly decision: EvidenceDecision;
  readonly feedback?: string | null;
}

export interface GetEvidenceBlobCommand {
  readonly evidenceId: string;
  readonly actorId: string;
  readonly actorRoles: readonly ActorRole[];
}

export interface ListMissionEvidencesCommand {
  readonly missionId: string;
  readonly actorId: string;
  readonly actorRoles: readonly ActorRole[];
  readonly pendingOnly?: boolean;
}

export interface ListAttemptEvidencesCommand {
  readonly attemptId: string;
  readonly actorId: string;
  readonly actorRoles: readonly ActorRole[];
}

export interface EvidenceBlobResult {
  readonly data: Uint8Array;
  readonly mimeType: EvidenceImageMimeType;
  readonly sizeBytes: number;
}

@Injectable()
export class EvidenceService {
  constructor(
    @Inject(ATTEMPT_REPOSITORY)
    private readonly attempts: AttemptRepository,
    @Inject(ATTEMPT_MISSION_READER)
    private readonly missions: AttemptMissionReader,
    @Inject(EVIDENCE_REPOSITORY)
    private readonly evidences: EvidenceRepository,
    @Inject(EVIDENCE_STORAGE_PORT)
    private readonly storage: EvidenceStoragePort,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ID_GENERATOR) private readonly idGenerator: IdGenerator,
  ) {}

  async completeObjective(
    command: CompleteObjectiveCommand,
  ): Promise<MissionParticipantView> {
    const now = this.clock.now();
    const attempt = await this.requireAttempt(command.attemptId);
    if (attempt.explorerId !== command.actorId) {
      throw new ForbiddenAttemptActionError(attempt.id, 'complete objective');
    }

    const mission = await this.requireMission(attempt.missionId);
    const reconciled = await this.reconcileAndSave(attempt, mission, now);
    const updated = completeObjectiveDomain(
      {
        attempt: reconciled,
        mission,
        objectiveId: command.objectiveId,
        actorId: command.actorId,
      },
      now,
    );

    const events: OutboxMessage[] =
      updated.status === 'SUCCEEDED' ? [attemptFinished(updated, mission)] : [];
    await this.attempts.save(updated, { events });
    return toMissionParticipantView(updated, mission, now);
  }

  async submitEvidence(
    command: SubmitEvidenceCommand,
  ): Promise<{ attempt: MissionParticipantView; evidence: EvidenceView }> {
    const now = this.clock.now();
    const attempt = await this.requireAttempt(command.attemptId);
    if (attempt.explorerId !== command.actorId) {
      throw new ForbiddenAttemptActionError(attempt.id, 'submit evidence');
    }

    const mission = await this.requireMission(attempt.missionId);
    const reconciled = await this.reconcileAndSave(attempt, mission, now);
    const result = submitEvidenceDomain(
      {
        attempt: reconciled,
        mission,
        objectiveId: command.objectiveId,
        actorId: command.actorId,
        evidenceId: this.idGenerator.next(),
        payload: command.payload,
      },
      now,
    );

    await this.attempts.save(result.attempt, {
      evidence: { record: result.evidence, blob: result.blob },
    });

    return {
      attempt: toMissionParticipantView(result.attempt, mission, now),
      evidence: toEvidenceView({ evidence: result.evidence, review: null }),
    };
  }

  async reviewEvidence(
    command: ReviewEvidenceCommand,
  ): Promise<{ attempt: MissionParticipantView; evidence: EvidenceView }> {
    const now = this.clock.now();
    const record = await this.evidences.findById(command.evidenceId);
    if (record === null) {
      throw new EvidenceNotFoundError(command.evidenceId);
    }

    const attempt = await this.requireAttempt(record.evidence.attemptId);
    const mission = await this.requireMission(attempt.missionId);
    assertCanReviewMissionEvidence(
      mission,
      command.reviewerId,
      command.reviewerRoles,
      attempt.id,
    );

    const reconciled = await this.reconcileAndSave(attempt, mission, now);
    const result = reviewEvidenceDomain(
      {
        attempt: reconciled,
        mission,
        evidence: record.evidence,
        existingReview: record.review,
        reviewerId: command.reviewerId,
        reviewerRoles: command.reviewerRoles,
        reviewId: this.idGenerator.next(),
        decision: command.decision,
        feedback: command.feedback,
      },
      now,
    );

    const events: OutboxMessage[] = [
      evidenceReviewed(result.attempt, mission, record.evidence, result.review),
    ];
    if (isFinalAttemptStatus(result.attempt.status)) {
      events.push(attemptFinished(result.attempt, mission));
    }

    await this.attempts.save(result.attempt, {
      review: result.review,
      events,
    });

    return {
      attempt: toMissionParticipantView(result.attempt, mission, now),
      evidence: toEvidenceView({
        evidence: record.evidence,
        review: result.review,
      }),
    };
  }

  async getEvidenceBlob(
    command: GetEvidenceBlobCommand,
  ): Promise<EvidenceBlobResult> {
    const record = await this.evidences.findById(command.evidenceId);
    if (record === null) {
      throw new EvidenceNotFoundError(command.evidenceId);
    }

    const attempt = await this.requireAttempt(record.evidence.attemptId);
    const mission = await this.requireMission(attempt.missionId);
    assertCanReadEvidenceBlob(
      attempt,
      mission,
      command.actorId,
      command.actorRoles,
    );

    if (
      record.evidence.format !== 'IMAGE' ||
      record.evidence.mimeType === null
    ) {
      throw new EvidenceNotFoundError(command.evidenceId);
    }

    const data = await this.storage.readBlob(command.evidenceId);
    if (data === null) {
      throw new EvidenceNotFoundError(command.evidenceId);
    }

    return {
      data,
      mimeType: record.evidence.mimeType,
      sizeBytes: data.byteLength,
    };
  }

  async listMissionEvidences(
    command: ListMissionEvidencesCommand,
  ): Promise<EvidenceView[]> {
    const mission = await this.requireMission(command.missionId);
    assertCanReviewMissionEvidence(
      mission,
      command.actorId,
      command.actorRoles,
    );

    const items = await this.evidences.findByMission(mission.id, {
      pendingOnly: command.pendingOnly,
    });
    return items.map(toEvidenceView);
  }

  async listAttemptEvidences(
    command: ListAttemptEvidencesCommand,
  ): Promise<EvidenceView[]> {
    const attempt = await this.requireAttempt(command.attemptId);
    const mission = await this.requireMission(attempt.missionId);
    assertCanReadEvidenceBlob(
      attempt,
      mission,
      command.actorId,
      command.actorRoles,
    );

    const items = await this.evidences.findByAttempt(attempt.id);
    return items.map(toEvidenceView);
  }

  private async reconcileAndSave(
    attempt: Attempt,
    mission: Mission,
    now: Date,
  ): Promise<Attempt> {
    const { attempt: reconciled, changed } = reconcileAttemptExpiration(
      attempt,
      now,
    );
    if (!changed) return attempt;
    await this.attempts.save(reconciled, {
      events: [attemptFinished(reconciled, mission)],
    });
    return reconciled;
  }

  private async requireAttempt(attemptId: string): Promise<Attempt> {
    const attempt = await this.attempts.findById(attemptId);
    if (attempt === null) {
      throw new AttemptNotFoundError(attemptId);
    }
    return attempt;
  }

  private async requireMission(missionId: string): Promise<Mission> {
    const mission = await this.missions.findById(missionId);
    if (mission === null) {
      throw new MissionUnavailableError(missionId, 'mission not found');
    }
    return mission;
  }
}
