import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.js';
import { ID_GENERATOR, type IdGenerator } from '../../common/id-generator.js';
import type { Mission } from '../../missions/domain/mission.js';
import {
  AttemptAlreadyExistsError,
  AttemptNotFoundError,
  ForbiddenAttemptActionError,
  MissionUnavailableError,
} from '../domain/attempt.errors.js';
import type { Attempt } from '../domain/attempt.js';
import {
  abandonAttempt,
  assertCanReadAttempt,
  createAttempt,
  reconcileAttemptExpiration,
} from '../domain/attempt.lifecycle.js';
import {
  idempotencyKeySchema,
  toMissionParticipantView,
  type MissionParticipantView,
} from '../schemas/attempt.schemas.js';
import {
  ACCEPT_IDEMPOTENCY_STORE,
  ATTEMPT_MISSION_READER,
  ATTEMPT_REPOSITORY,
  type AcceptIdempotencyStore,
  type AttemptMissionReader,
  type AttemptRepository,
} from './attempt.repository.js';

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
    const key =
      command.idempotencyKey !== undefined
        ? idempotencyKeySchema.parse(command.idempotencyKey)
        : undefined;

    if (key !== undefined) {
      const existingId = await this.idempotency.findAttemptId({
        explorerId: command.explorerId,
        missionId: command.missionId,
        key,
      });
      if (existingId !== null) {
        const existing = await this.requireAttempt(existingId);
        const reconciled = await this.reconcileAndSave(existing, now);
        const mission = await this.requireMission(reconciled.missionId);
        return toMissionParticipantView(reconciled, mission, now);
      }
    }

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
      {
        id: this.idGenerator.next(),
        mission,
        explorerId: command.explorerId,
      },
      now,
    );

    await this.attempts.save(attempt);
    if (key !== undefined) {
      await this.idempotency.save(
        { explorerId: command.explorerId, missionId: command.missionId, key },
        attempt.id,
      );
    }

    return toMissionParticipantView(attempt, mission, now);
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

    const reconciled = await this.reconcileAndSave(attempt, now);
    const mission = await this.requireMission(reconciled.missionId);
    return toMissionParticipantView(reconciled, mission, now);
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

    const reconciled = await this.reconcileAndSave(attempt, now);
    const abandoned = abandonAttempt(reconciled, actorId, now);
    await this.attempts.save(abandoned);

    const mission = await this.requireMission(abandoned.missionId);
    return toMissionParticipantView(abandoned, mission, now);
  }

  /**
   * UC-04.3 + A-06: sweeps overdue `IN_PROGRESS` attempts and marks them `EXPIRED`.
   * Returns their IDs so the future periodic job can emit `quest.attempt.finished` (`EXPIRED`).
   */
  async expireOverdueAttempts(): Promise<{ expiredAttemptIds: string[] }> {
    const now = this.clock.now();
    const overdue = await this.attempts.findOverdueInProgress(now);
    const expiredAttemptIds: string[] = [];

    for (const attempt of overdue) {
      const { attempt: reconciled, changed } = reconcileAttemptExpiration(
        attempt,
        now,
      );
      if (changed) {
        await this.attempts.save(reconciled);
        expiredAttemptIds.push(reconciled.id);
      }
    }

    return { expiredAttemptIds };
  }

  private async reconcileAndSave(
    attempt: Attempt,
    now: Date,
  ): Promise<Attempt> {
    const { attempt: reconciled, changed } = reconcileAttemptExpiration(
      attempt,
      now,
    );
    if (changed) {
      await this.attempts.save(reconciled);
    }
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
