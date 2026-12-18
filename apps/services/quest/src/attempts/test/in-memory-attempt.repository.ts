import type { OutboxMessage } from '../../events/outbox-message.js';
import type { Mission } from '../../missions/domain/mission.js';
import type {
  AcceptIdempotencyScope,
  AcceptIdempotencyStore,
  AttemptListQuery,
  AttemptMissionReader,
  AttemptPage,
  AttemptRepository,
  AttemptSaveOptions,
  ReviewIdempotencyScope,
  ReviewIdempotencyStore,
} from '../application/attempt.repository.js';
import type { Attempt } from '../domain/attempt.js';
import { isAttemptExpiredAt } from '../domain/attempt.lifecycle.js';
import {
  AttemptConcurrentModificationError,
  EvidenceAlreadyReviewedError,
} from '../domain/attempt.errors.js';
import type {
  EvidenceReview,
  EvidenceSubmission,
  XpAward,
} from '../domain/attempt.types.js';

export class InMemoryAttemptRepository implements AttemptRepository {
  private readonly store = new Map<string, Attempt>();
  /** Every event saved with an attempt, in order: the outbox of the tests. */
  readonly events: OutboxMessage[] = [];

  constructor(
    private readonly idempotency = new InMemoryAcceptIdempotencyStore(),
    private readonly reviewIdempotency = new InMemoryReviewIdempotencyStore(),
  ) {}

  async findById(id: string): Promise<Attempt | null> {
    return this.store.get(id) ?? null;
  }

  async findByMissionAndExplorer(
    missionId: string,
    explorerId: string,
  ): Promise<Attempt | null> {
    for (const attempt of this.store.values()) {
      if (
        attempt.missionId === missionId &&
        attempt.explorerId === explorerId
      ) {
        return attempt;
      }
    }
    return null;
  }

  async findByExplorer(
    explorerId: string,
    query: AttemptListQuery,
  ): Promise<AttemptPage> {
    const matched = [...this.store.values()]
      .filter(
        (attempt) =>
          attempt.explorerId === explorerId &&
          (query.status === undefined || attempt.status === query.status),
      )
      .sort(
        (a, b) =>
          b.acceptedAt.getTime() - a.acceptedAt.getTime() ||
          b.id.localeCompare(a.id),
      );
    return {
      items: matched.slice(query.offset, query.offset + query.limit),
      total: matched.length,
    };
  }

  async findOverdueInProgress(
    now: Date,
    explorerId?: string,
  ): Promise<Attempt[]> {
    const overdue: Attempt[] = [];
    for (const attempt of this.store.values()) {
      if (
        attempt.status === 'IN_PROGRESS' &&
        (explorerId === undefined || attempt.explorerId === explorerId) &&
        isAttemptExpiredAt(attempt, now)
      ) {
        overdue.push(attempt);
      }
    }
    return overdue;
  }

  async save(
    attempt: Attempt,
    {
      events = [],
      idempotency,
      reviewIdempotency,
      evidenceReview,
      xpAward,
    }: AttemptSaveOptions = {},
  ): Promise<void> {
    // Same optimistic concurrency as the Prisma adapter (ADR-06): a save on a
    // stale aggregate is rejected before anything is mutated.
    const existing = this.store.get(attempt.id);
    if (existing !== undefined && existing.version !== attempt.version) {
      throw new AttemptConcurrentModificationError(attempt.id);
    }
    if (evidenceReview !== undefined) {
      if (this.reviews.has(evidenceReview.evidenceId)) {
        throw new EvidenceAlreadyReviewedError(evidenceReview.evidenceId);
      }
    }
    if (xpAward !== undefined && this.xpAwards.has(xpAward.attemptId)) {
      throw new AttemptConcurrentModificationError(attempt.id);
    }

    const created = existing === undefined;
    this.store.set(
      attempt.id,
      created ? attempt : { ...attempt, version: attempt.version + 1 },
    );
    if (created && idempotency !== undefined) {
      this.idempotency.record(idempotency, attempt.id);
    }
    if (evidenceReview !== undefined) {
      this.reviews.set(evidenceReview.evidenceId, evidenceReview);
    }
    if (xpAward !== undefined) {
      this.xpAwards.set(xpAward.attemptId, xpAward);
    }
    if (reviewIdempotency !== undefined) {
      this.reviewIdempotency.record(reviewIdempotency, attempt.id);
    }
    this.events.push(...events);
  }

  count(): number {
    return this.store.size;
  }

  private readonly evidence = new Map<string, EvidenceSubmission>();
  private readonly reviews = new Map<string, EvidenceReview>();
  readonly xpAwards = new Map<string, XpAward>();

  async findEvidenceById(id: string): Promise<EvidenceSubmission | null> {
    return this.evidence.get(id) ?? null;
  }

  async findEvidenceReviewByEvidenceId(
    evidenceId: string,
  ): Promise<EvidenceReview | null> {
    return this.reviews.get(evidenceId) ?? null;
  }

  seedEvidence(evidence: EvidenceSubmission): void {
    this.evidence.set(evidence.id, evidence);
  }
}

export class InMemoryAcceptIdempotencyStore implements AcceptIdempotencyStore {
  private readonly records = new Map<string, string>();

  async findAttemptId(scope: AcceptIdempotencyScope): Promise<string | null> {
    return this.records.get(this.toKey(scope)) ?? null;
  }

  /** Called by InMemoryAttemptRepository.save, as the Prisma adapter does in its transaction. */
  record(scope: AcceptIdempotencyScope, attemptId: string): void {
    const key = this.toKey(scope);
    if (!this.records.has(key)) {
      this.records.set(key, attemptId);
    }
  }

  private toKey(scope: AcceptIdempotencyScope): string {
    return `${scope.explorerId}:${scope.missionId}:${scope.key}`;
  }
}

export class InMemoryReviewIdempotencyStore implements ReviewIdempotencyStore {
  private readonly records = new Map<string, string>();

  async findAttemptId(scope: ReviewIdempotencyScope): Promise<string | null> {
    return this.records.get(this.toKey(scope)) ?? null;
  }

  /** Called by InMemoryAttemptRepository.save, as the Prisma adapter does in its transaction. */
  record(scope: ReviewIdempotencyScope, attemptId: string): void {
    const key = this.toKey(scope);
    if (!this.records.has(key)) {
      this.records.set(key, attemptId);
    }
  }

  private toKey(scope: ReviewIdempotencyScope): string {
    return `${scope.reviewerId}:${scope.evidenceId}:${scope.key}`;
  }
}

export class InMemoryAttemptMissionReader implements AttemptMissionReader {
  private readonly store = new Map<string, Mission>();

  seed(mission: Mission): void {
    this.store.set(mission.id, mission);
  }

  async findById(id: string): Promise<Mission | null> {
    return this.store.get(id) ?? null;
  }
}
