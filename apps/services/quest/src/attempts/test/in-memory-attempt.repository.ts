import type { Mission } from '../../missions/domain/mission.js';
import type {
  AcceptIdempotencyScope,
  AcceptIdempotencyStore,
  AttemptMissionReader,
  AttemptRepository,
} from '../application/attempt.repository.js';
import type { Attempt } from '../domain/attempt.js';
import { isAttemptExpiredAt } from '../domain/attempt.lifecycle.js';

export class InMemoryAttemptRepository implements AttemptRepository {
  private readonly store = new Map<string, Attempt>();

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

  async save(attempt: Attempt): Promise<void> {
    this.store.set(attempt.id, attempt);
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

  async save(scope: AcceptIdempotencyScope, attemptId: string): Promise<void> {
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
