import type { OutboxMessage } from '../../events/outbox-message.js';
import type { Mission } from '../../missions/domain/mission.js';
import type { Attempt } from '../domain/attempt.js';
import type { Evidence, EvidenceReview } from '../domain/evidence.js';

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
  /**
   * Saves the attempt and, in the same transaction (manifesto §3, RNF-07):
   * - writes `events` to the outbox;
   * - on creation, records `idempotency` for the attempt. A key already
   *   recorded keeps its first attempt.
   * Either everything is stored or nothing is. Creating a second attempt for
   * the same mission and explorer throws `AttemptAlreadyExistsError` (A-02).
   */
  save(attempt: Attempt, options?: AttemptSaveOptions): Promise<void>;
}

export interface AttemptSaveOptions {
  readonly events?: readonly OutboxMessage[];
  readonly idempotency?: AcceptIdempotencyScope;
  readonly evidence?: {
    readonly record: Evidence;
    readonly blob: Uint8Array | null;
  };
  readonly review?: EvidenceReview;
}

export interface AcceptIdempotencyScope {
  readonly explorerId: string;
  readonly missionId: string;
  readonly key: string;
}

/** Reads the keys `AttemptRepository.save` records with a new attempt. */
export interface AcceptIdempotencyStore {
  findAttemptId(scope: AcceptIdempotencyScope): Promise<string | null>;
}

/**
 * Minimal read-only port used by `AttemptsService` to load a mission.
 * Any `MissionRepository` implementation satisfies it structurally.
 */
export interface AttemptMissionReader {
  findById(id: string): Promise<Mission | null>;
}
