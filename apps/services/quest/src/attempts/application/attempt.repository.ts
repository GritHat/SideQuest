import type { OutboxMessage } from '../../events/outbox-message.js';
import type { Mission } from '../../missions/domain/mission.js';
import type { Attempt } from '../domain/attempt.js';
import type {
  AttemptStatus,
  EvidenceReview,
  EvidenceSubmission,
  XpAward,
} from '../domain/attempt.types.js';

export const ATTEMPT_REPOSITORY = Symbol('ATTEMPT_REPOSITORY');
export const ACCEPT_IDEMPOTENCY_STORE = Symbol('ACCEPT_IDEMPOTENCY_STORE');
export const REVIEW_IDEMPOTENCY_STORE = Symbol('REVIEW_IDEMPOTENCY_STORE');
export const ATTEMPT_MISSION_READER = Symbol('ATTEMPT_MISSION_READER');

export interface AttemptListQuery {
  readonly status?: AttemptStatus;
  readonly limit: number;
  readonly offset: number;
}

export interface AttemptPage {
  readonly items: readonly Attempt[];
  readonly total: number;
}

export interface AttemptRepository {
  findById(id: string): Promise<Attempt | null>;
  findByMissionAndExplorer(
    missionId: string,
    explorerId: string,
  ): Promise<Attempt | null>;
  findByExplorer(
    explorerId: string,
    query: AttemptListQuery,
  ): Promise<AttemptPage>;
  findOverdueInProgress(now: Date, explorerId?: string): Promise<Attempt[]>;
  findEvidenceById(id: string): Promise<EvidenceSubmission | null>;
  findEvidenceReviewByEvidenceId(
    evidenceId: string,
  ): Promise<EvidenceReview | null>;
  /**
   * Saves the attempt and, in the same transaction (manifesto §3, RNF-07):
   * - writes `events` to the outbox;
   * - on creation, records `idempotency` for the attempt. A key already
   *   recorded keeps its first attempt.
   * - when `evidenceReview` is set, records `reviewIdempotency` for it and
   *   rejects a review already recorded for the same evidence.
   * - rejects the save when the persisted attempt changed since it was
   *   loaded (optimistic concurrency on `version`, ADR-06): the caller
   *   reloads and retries.
   * Either everything is stored or nothing is. Creating a second attempt for
   * the same mission and explorer throws `AttemptAlreadyExistsError` (A-02).
   */
  save(attempt: Attempt, options?: AttemptSaveOptions): Promise<void>;
}

export interface AttemptSaveOptions {
  readonly events?: readonly OutboxMessage[];
  readonly idempotency?: AcceptIdempotencyScope;
  readonly reviewIdempotency?: ReviewIdempotencyScope;
  readonly evidenceReview?: EvidenceReview;
  readonly xpAward?: XpAward;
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

export interface ReviewIdempotencyScope {
  readonly reviewerId: string;
  readonly evidenceId: string;
  readonly key: string;
}

/** Reads the keys `AttemptRepository.save` records with an evidence review. */
export interface ReviewIdempotencyStore {
  findAttemptId(scope: ReviewIdempotencyScope): Promise<string | null>;
}

/**
 * Minimal read-only port used by `AttemptsService` to load a mission.
 * Any `MissionRepository` implementation satisfies it structurally.
 */
export interface AttemptMissionReader {
  findById(id: string): Promise<Mission | null>;
}
