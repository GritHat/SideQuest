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
} from '../application/attempt.repository.js';
import type { Attempt } from '../domain/attempt.js';
import { isAttemptExpiredAt } from '../domain/attempt.lifecycle.js';

export class InMemoryAttemptRepository implements AttemptRepository {
  private readonly store = new Map<string, Attempt>();
  /** Every event saved with an attempt, in order: the outbox of the tests. */
  readonly events: OutboxMessage[] = [];

  constructor(
    private readonly idempotency = new InMemoryAcceptIdempotencyStore(),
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
    { events = [], idempotency }: AttemptSaveOptions = {},
  ): Promise<void> {
    const created = !this.store.has(attempt.id);
    this.store.set(attempt.id, attempt);
    if (created && idempotency !== undefined) {
      this.idempotency.record(idempotency, attempt.id);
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
