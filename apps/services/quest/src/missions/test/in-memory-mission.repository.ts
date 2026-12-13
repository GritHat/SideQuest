import type { OutboxMessage } from '../../events/outbox-message.js';
import type { MissionRepository } from '../application/mission.repository.js';
import type { Mission } from '../domain/mission.js';

export class InMemoryMissionRepository implements MissionRepository {
  private readonly store = new Map<string, Mission>();
  /** Every event saved with a mission, in order: the outbox of the tests. */
  readonly events: OutboxMessage[] = [];

  async findById(id: string): Promise<Mission | null> {
    return this.store.get(id) ?? null;
  }

  async save(
    mission: Mission,
    events: readonly OutboxMessage[] = [],
  ): Promise<void> {
    this.store.set(mission.id, mission);
    this.events.push(...events);
  }

  async delete(id: string): Promise<void> {
    this.store.delete(id);
  }

  count(): number {
    return this.store.size;
  }
}
