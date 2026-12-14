import type { OutboxMessage } from '../../events/outbox-message.js';
import type { Mission } from '../../missions/domain/mission.js';
import type {
  AcceptIdempotencyScope,
  AcceptIdempotencyStore,
  AttemptMissionReader,
  AttemptRepository,
  AttemptSaveOptions,
} from '../application/attempt.repository.js';
import type {
  EvidenceRepository,
  EvidenceStoragePort,
  EvidenceWithReview,
  FindMissionEvidencesOptions,
} from '../application/evidence.repository.js';
import type { Attempt } from '../domain/attempt.js';
import { isAttemptExpiredAt } from '../domain/attempt.lifecycle.js';
import { EvidenceAlreadyReviewedError } from '../domain/evidence.errors.js';
import type { Evidence, EvidenceReview } from '../domain/evidence.js';

export class InMemoryAttemptRepository implements AttemptRepository {
  private readonly store = new Map<string, Attempt>();
  /** Every event saved with an attempt, in order: the outbox of the tests. */
  readonly events: OutboxMessage[] = [];

  constructor(
    private readonly idempotency = new InMemoryAcceptIdempotencyStore(),
    private readonly evidences = new InMemoryEvidenceStore(),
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

  async findOverdueInProgress(now: Date): Promise<Attempt[]> {
    const overdue: Attempt[] = [];
    for (const attempt of this.store.values()) {
      if (
        attempt.status === 'IN_PROGRESS' &&
        isAttemptExpiredAt(attempt, now)
      ) {
        overdue.push(attempt);
      }
    }
    return overdue;
  }

  async save(
    attempt: Attempt,
    { events = [], idempotency, evidence, review }: AttemptSaveOptions = {},
  ): Promise<void> {
    if (review !== undefined && this.evidences.hasReview(review.evidenceId)) {
      throw new EvidenceAlreadyReviewedError(review.evidenceId);
    }
    const created = !this.store.has(attempt.id);
    this.store.set(attempt.id, attempt);
    if (created && idempotency !== undefined) {
      this.idempotency.record(idempotency, attempt.id);
    }
    if (evidence !== undefined) {
      this.evidences.recordEvidence(
        attempt.missionId,
        evidence.record,
        evidence.blob,
      );
    }
    if (review !== undefined) {
      this.evidences.recordReview(review);
    }
    this.events.push(...events);
  }

  count(): number {
    return this.store.size;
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

export class InMemoryAttemptMissionReader implements AttemptMissionReader {
  private readonly store = new Map<string, Mission>();

  seed(mission: Mission): void {
    this.store.set(mission.id, mission);
  }

  async findById(id: string): Promise<Mission | null> {
    return this.store.get(id) ?? null;
  }
}

export class InMemoryEvidenceStore
  implements EvidenceRepository, EvidenceStoragePort
{
  private readonly records = new Map<
    string,
    { missionId: string; evidence: Evidence }
  >();
  private readonly blobs = new Map<string, Uint8Array>();
  private readonly reviews = new Map<string, EvidenceReview>();

  recordEvidence(
    missionId: string,
    evidence: Evidence,
    blob: Uint8Array | null,
  ): void {
    this.records.set(evidence.id, { missionId, evidence });
    if (blob !== null) {
      this.blobs.set(evidence.id, Uint8Array.from(blob));
    }
  }

  recordReview(review: EvidenceReview): void {
    this.reviews.set(review.evidenceId, review);
  }

  hasReview(evidenceId: string): boolean {
    return this.reviews.has(evidenceId);
  }

  async findById(evidenceId: string): Promise<EvidenceWithReview | null> {
    const entry = this.records.get(evidenceId);
    if (entry === undefined) return null;
    return {
      evidence: entry.evidence,
      review: this.reviews.get(evidenceId) ?? null,
    };
  }

  async findByAttempt(attemptId: string): Promise<EvidenceWithReview[]> {
    const result: EvidenceWithReview[] = [];
    for (const { evidence } of this.records.values()) {
      if (evidence.attemptId === attemptId) {
        result.push({
          evidence,
          review: this.reviews.get(evidence.id) ?? null,
        });
      }
    }
    return result.sort(
      (a, b) =>
        a.evidence.submittedAt.getTime() - b.evidence.submittedAt.getTime() ||
        a.evidence.id.localeCompare(b.evidence.id),
    );
  }

  async findByMission(
    missionId: string,
    options: FindMissionEvidencesOptions = {},
  ): Promise<EvidenceWithReview[]> {
    const result: EvidenceWithReview[] = [];
    for (const entry of this.records.values()) {
      if (entry.missionId !== missionId) continue;
      const review = this.reviews.get(entry.evidence.id) ?? null;
      if (options.pendingOnly && review !== null) continue;
      result.push({ evidence: entry.evidence, review });
    }
    return result.sort(
      (a, b) =>
        a.evidence.submittedAt.getTime() - b.evidence.submittedAt.getTime() ||
        a.evidence.id.localeCompare(b.evidence.id),
    );
  }

  async readBlob(evidenceId: string): Promise<Uint8Array | null> {
    const blob = this.blobs.get(evidenceId);
    return blob === undefined ? null : Uint8Array.from(blob);
  }
}
