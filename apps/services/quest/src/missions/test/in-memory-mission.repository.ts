import type { MissionRepository } from '../application/mission.repository.js';
import type { Mission } from '../domain/mission.js';

export class InMemoryMissionRepository implements MissionRepository {
  private readonly store = new Map<string, Mission>();

  async findById(id: string): Promise<Mission | null> {
    return this.store.get(id) ?? null;
  }

  async save(mission: Mission): Promise<void> {
    this.store.set(mission.id, mission);
  }

  async delete(id: string): Promise<void> {
    this.store.delete(id);
  }

  count(): number {
    return this.store.size;
  }
}
