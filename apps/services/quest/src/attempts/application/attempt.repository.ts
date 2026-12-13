import type { Mission } from '../../missions/domain/mission.js';
import type { Attempt } from '../domain/attempt.js';

export const ATTEMPT_REPOSITORY = Symbol('ATTEMPT_REPOSITORY');
export const ACCEPT_IDEMPOTENCY_STORE = Symbol('ACCEPT_IDEMPOTENCY_STORE');
export const ATTEMPT_MISSION_READER = Symbol('ATTEMPT_MISSION_READER');

export interface AttemptRepository {
  findById(id: string): Promise<Attempt | null>;
  findByMissionAndExplorer(
    missionId: string,
    explorerId: string,
  ): Promise<Attempt | null>;
  findOverdueInProgress(now: Date): Promise<Attempt[]>;
  save(attempt: Attempt): Promise<void>;
}

export interface AcceptIdempotencyScope {
  readonly explorerId: string;
  readonly missionId: string;
  readonly key: string;
}

export interface AcceptIdempotencyStore {
  findAttemptId(scope: AcceptIdempotencyScope): Promise<string | null>;
  save(scope: AcceptIdempotencyScope, attemptId: string): Promise<void>;
}

/**
 * Minimal read-only port used by `AttemptsService` to load a mission.
 * Any `MissionRepository` implementation satisfies it structurally.
 */
export interface AttemptMissionReader {
  findById(id: string): Promise<Mission | null>;
}
