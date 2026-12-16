import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.js';
import { ID_GENERATOR, type IdGenerator } from '../../common/id-generator.js';
import type { Mission } from '../../missions/domain/mission.js';
import {
  AttemptAlreadyExistsError,
  AttemptConcurrentModificationError,
  AttemptExpiredError,
  AttemptNotFoundError,
  ForbiddenAttemptActionError,
  MissionUnavailableError,
  ObjectiveNotFoundError,
  EvidenceAlreadyReviewedError,
  EvidenceNotFoundError,
} from '../domain/attempt.errors.js';
import type { Attempt } from '../domain/attempt.js';
import {
  abandonAttempt,
  assertCanReadAttempt,
  assertEvidenceReviewer,
  completeObjective as completeObjectiveProgress,
  createAttempt,
  reconcileAttemptExpiration,
  verifyEvidence,
} from '../domain/attempt.lifecycle.js';
import {
  idempotencyKeySchema,
  toMissionParticipantView,
  type ListMyAttemptsQueryDto,
  type MissionParticipantPage,
  type MissionParticipantView,
} from '../schemas/attempt.schemas.js';
import {
  attemptAccepted,
  attemptFinished,
  evidenceReviewed,
} from './attempt-events.js';
import {
  ACCEPT_IDEMPOTENCY_STORE,
  type AcceptIdempotencyScope,
  ATTEMPT_MISSION_READER,
  ATTEMPT_REPOSITORY,
  REVIEW_IDEMPOTENCY_STORE,
  type AcceptIdempotencyStore,
  type AttemptMissionReader,
  type AttemptRepository,
  type ReviewIdempotencyScope,
  type ReviewIdempotencyStore,
} from './attempt.repository.js';
import type { ActorRole } from '../../missions/domain/mission.types.js';
import type { EvidenceDecision } from '../domain/attempt.types.js';

export interface AcceptMissionCommand {
  readonly missionId: string;
  readonly explorerId: string;
  readonly idempotencyKey?: string;
}

@Injectable()
export class AttemptsService {
  constructor(
    @Inject(ATTEMPT_REPOSITORY)
    private readonly attempts: AttemptRepository,
    @Inject(ATTEMPT_MISSION_READER)
    private readonly missions: AttemptMissionReader,
    @Inject(ACCEPT_IDEMPOTENCY_STORE)
    private readonly idempotency: AcceptIdempotencyStore,
    @Inject(REVIEW_IDEMPOTENCY_STORE)
    private readonly reviewIdempotency: ReviewIdempotencyStore,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ID_GENERATOR) private readonly idGenerator: IdGenerator,
  ) {}

  /**
   * UC-04 / UC-04.1 + RNF-07: accepts a published mission for `explorerId` and reveals
   * its objectives and exact location. Retries with the same `idempotencyKey` return
   * the existing attempt without restarting the timer (ext. 6c).
   */
  async acceptMission(
    command: AcceptMissionCommand,
  ): Promise<MissionParticipantView> {
    const now = this.clock.now();
    const scope: AcceptIdempotencyScope | undefined =
      command.idempotencyKey !== undefined
        ? {
            explorerId: command.explorerId,
            missionId: command.missionId,
            key: idempotencyKeySchema.parse(command.idempotencyKey),
          }
        : undefined;

    if (scope !== undefined) {
      const replay = await this.replay(scope, now);
      if (replay !== null) return replay;
    }

    try {
      return await this.acceptNew(command, scope, now);
    } catch (error) {
      // A concurrent retry with the same key won the race, before our check or
      // during our save: answer as its replay (ext. 6c). A different key stays 6a.
      if (error instanceof AttemptAlreadyExistsError && scope !== undefined) {
        const replay = await this.replay(scope, now);
        if (replay !== null) return replay;
      }
      throw error;
    }
  }

  /**
   * R04 / UC-04.2 / UC-06.1 + A-06: lists the caller's own attempts newest first,
   * reconciling any overdue IN_PROGRESS attempts before applying status filters and
   * pagination so `status`, `remainingMs` and `total` are always server-authoritative.
   */
  async listForExplorer(
    explorerId: string,
    query: ListMyAttemptsQueryDto,
  ): Promise<MissionParticipantPage> {
    const now = this.clock.now();
    const missions = new Map<string, Mission>();
    const loadMission = async (missionId: string): Promise<Mission> => {
      let mission = missions.get(missionId);
      if (mission === undefined) {
        mission = await this.requireMission(missionId);
        missions.set(missionId, mission);
      }
      return mission;
    };

    const overdue = await this.attempts.findOverdueInProgress(now, explorerId);
    for (const attempt of overdue) {
      const mission = await loadMission(attempt.missionId);
      await this.reconcileAndSave(attempt, mission, now);
    }

    const page = await this.attempts.findByExplorer(explorerId, query);
    const items = await Promise.all(
      page.items.map(async (attempt) => {
        const mission = await loadMission(attempt.missionId);
        return toMissionParticipantView(attempt, mission, now);
      }),
    );

    return { items, total: page.total };
  }

  /**
   * UC-04.2 + A-06 + RNF-06: reads the explorer's attempt, reconciling and persisting
   * expiration on read so `status`, `serverNow` and `remainingMs` are always authoritative.
   */
  async getAttempt(
    attemptId: string,
    actorId: string,
  ): Promise<MissionParticipantView> {
    const now = this.clock.now();
    const attempt = await this.requireAttempt(attemptId);
    assertCanReadAttempt(attempt, actorId);

    const mission = await this.requireMission(attempt.missionId);
    const reconciled = await this.reconcileAndSave(attempt, mission, now);
    return toMissionParticipantView(reconciled, mission, now);
  }

  /** UC-05.1: completes a self-reported objective and returns current progress. */
  async completeObjective(
    attemptId: string,
    objectiveId: string,
    actorId: string,
  ): Promise<MissionParticipantView> {
    const now = this.clock.now();
    const attempt = await this.requireAttempt(attemptId);
    if (attempt.explorerId !== actorId) {
      throw new ForbiddenAttemptActionError(attempt.id, 'complete objective');
    }

    const mission = await this.requireMission(attempt.missionId);
    const reconciled = await this.reconcileAndSave(attempt, mission, now);
    if (reconciled.status === 'EXPIRED') {
      throw new AttemptExpiredError(reconciled.id);
    }
    const objective = mission.objectives.find(
      (item) => item.id === objectiveId,
    );
    if (objective === undefined) {
      throw new ObjectiveNotFoundError(objectiveId);
    }
    const { attempt: completed, xpAward } = completeObjectiveProgress(
      reconciled,
      mission,
      objective,
      actorId,
      now,
      this.idGenerator.next(),
    );
    if (completed !== reconciled) {
      // A-08: quest.attempt.finished.v1 carries the XP of a SUCCEEDED attempt;
      // the ledger row is written in the same transaction by the repository.
      const events =
        completed.status === 'SUCCEEDED'
          ? [attemptFinished(completed, mission)]
          : [];
      await this.attempts.save(completed, {
        events,
        xpAward: xpAward ?? undefined,
      });
    }
    return toMissionParticipantView(completed, mission, now);
  }

  /**
   * UC-05.4 + A-05 + A-06: permanently abandons an active attempt (0 XP).
   * If the attempt has already reached its deadline, persists `EXPIRED` and throws `AttemptExpiredError`.
   */
  async abandon(
    attemptId: string,
    actorId: string,
  ): Promise<MissionParticipantView> {
    const now = this.clock.now();
    const attempt = await this.requireAttempt(attemptId);
    if (attempt.explorerId !== actorId) {
      throw new ForbiddenAttemptActionError(attempt.id, 'abandon');
    }

    const mission = await this.requireMission(attempt.missionId);
    const reconciled = await this.reconcileAndSave(attempt, mission, now);
    const abandoned = abandonAttempt(reconciled, actorId, now);
    await this.attempts.save(abandoned, {
      events: [attemptFinished(abandoned, mission)],
    });
    return toMissionParticipantView(abandoned, mission, now);
  }

  /**
   * UC-04.3 + A-06: sweeps overdue `IN_PROGRESS` attempts and marks them `EXPIRED`,
   * each with its `quest.attempt.finished.v1` (`EXPIRED`) in the same transaction.
   */
  async expireOverdueAttempts(): Promise<{ expiredAttemptIds: string[] }> {
    const now = this.clock.now();
    const overdue = await this.attempts.findOverdueInProgress(now);
    const expiredAttemptIds: string[] = [];
    const missions = new Map<string, Mission>();

    for (const attempt of overdue) {
      let mission = missions.get(attempt.missionId);
      if (mission === undefined) {
        mission = await this.requireMission(attempt.missionId);
        missions.set(mission.id, mission);
      }
      const reconciled = await this.reconcileAndSave(attempt, mission, now);
      if (reconciled !== attempt) {
        expiredAttemptIds.push(reconciled.id);
      }
    }

    return { expiredAttemptIds };
  }

  /**
   * UC-05.3 + RNF-07: the author or an admin approves/rejects submitted evidence.
   * Authorization is checked before any existence probing (§0.6, RNF-02); a
   * retry with the same `Idempotency-Key` replays the review outcome instead
   * of a 409. The review uniqueness and the XP award are enforced inside the
   * save transaction.
   */
  async reviewEvidence(
    attemptId: string,
    evidenceId: string,
    reviewerId: string,
    reviewerRoles: readonly ActorRole[],
    decision: EvidenceDecision,
    feedback: string | null,
    idempotencyKey?: string,
  ): Promise<MissionParticipantView> {
    const now = this.clock.now();
    const scope: ReviewIdempotencyScope | undefined =
      idempotencyKey !== undefined
        ? {
            reviewerId,
            evidenceId,
            key: idempotencyKeySchema.parse(idempotencyKey),
          }
        : undefined;

    if (scope !== undefined) {
      const replay = await this.reviewReplay(scope, now);
      if (replay !== null) return replay;
    }

    const attempt = await this.requireAttempt(attemptId);
    const mission = await this.requireMission(attempt.missionId);
    // Existence and review state of other people's evidence must not be
    // probeable: 403 wins over 404 and 409.
    assertEvidenceReviewer(attempt, mission, reviewerId, reviewerRoles);

    const evidence = await this.attempts.findEvidenceById(evidenceId);
    if (evidence === null || evidence.attemptId !== attempt.id) {
      throw new EvidenceNotFoundError(evidenceId);
    }
    // After authorization, so existence stays unprobeable to outsiders; the
    // unique index re-checks it inside the save transaction (RNF-07).
    const existingReview =
      await this.attempts.findEvidenceReviewByEvidenceId(evidenceId);
    if (existingReview !== null) {
      throw new EvidenceAlreadyReviewedError(evidenceId);
    }

    const result = verifyEvidence(
      attempt,
      mission,
      evidence,
      reviewerId,
      reviewerRoles,
      decision,
      feedback,
      this.idGenerator.next(),
      this.idGenerator.next(),
      now,
    );

    const events = [evidenceReviewed(result.attempt, mission, result.review)];
    if (
      result.attempt.status === 'SUCCEEDED' ||
      result.attempt.status === 'EXPIRED'
    ) {
      events.push(attemptFinished(result.attempt, mission));
    }

    try {
      await this.attempts.save(result.attempt, {
        events,
        evidenceReview: result.review,
        xpAward: result.xpAward ?? undefined,
        reviewIdempotency: scope,
      });
    } catch (error) {
      // A concurrent retry with the same key won the race: answer as its
      // replay instead of a concurrency conflict (RNF-07).
      if (
        error instanceof AttemptConcurrentModificationError &&
        scope !== undefined
      ) {
        const replay = await this.reviewReplay(scope, now);
        if (replay !== null) return replay;
      }
      throw error;
    }

    return toMissionParticipantView(result.attempt, mission, now);
  }

  private async acceptNew(
    command: AcceptMissionCommand,
    scope: AcceptIdempotencyScope | undefined,
    now: Date,
  ): Promise<MissionParticipantView> {
    const mission = await this.missions.findById(command.missionId);
    if (mission === null) {
      throw new MissionUnavailableError(command.missionId, 'mission not found');
    }

    const existing = await this.attempts.findByMissionAndExplorer(
      command.missionId,
      command.explorerId,
    );
    if (existing !== null) {
      throw new AttemptAlreadyExistsError(
        command.missionId,
        existing.id,
        existing.acceptedAt,
      );
    }

    const attempt = createAttempt(
      { id: this.idGenerator.next(), mission, explorerId: command.explorerId },
      now,
    );
    // Attempt, idempotency key and quest.attempt.accepted.v1 in one transaction.
    await this.attempts.save(attempt, {
      events: [attemptAccepted(attempt, mission)],
      idempotency: scope,
    });
    return toMissionParticipantView(attempt, mission, now);
  }

  /** The attempt recorded under `scope`, reconciled, or null when the key is new. */
  private async replay(
    scope: AcceptIdempotencyScope,
    now: Date,
  ): Promise<MissionParticipantView | null> {
    const existingId = await this.idempotency.findAttemptId(scope);
    if (existingId === null) return null;
    const existing = await this.requireAttempt(existingId);
    const mission = await this.requireMission(existing.missionId);
    const reconciled = await this.reconcileAndSave(existing, mission, now);
    return toMissionParticipantView(reconciled, mission, now);
  }

  /** The attempt of the review recorded under `scope`, or null when the key is new. */
  private async reviewReplay(
    scope: ReviewIdempotencyScope,
    now: Date,
  ): Promise<MissionParticipantView | null> {
    const existingId = await this.reviewIdempotency.findAttemptId(scope);
    if (existingId === null) return null;
    const existing = await this.requireAttempt(existingId);
    const mission = await this.requireMission(existing.missionId);
    const reconciled = await this.reconcileAndSave(existing, mission, now);
    return toMissionParticipantView(reconciled, mission, now);
  }

  /**
   * A-06: persists EXPIRED once the deadline has passed, with its
   * quest.attempt.finished.v1. Returns the same object when nothing changed.
   */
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
