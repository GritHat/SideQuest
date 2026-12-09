import type { MissionRepository } from '../application/mission.repository.js';
import { haversineDistanceMeters } from '../domain/approximate-zone.js';
import type { Mission } from '../domain/mission.js';
import type {
  ApproximateZone,
  GeoPoint,
} from '../domain/mission.types.js';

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

  async findNearBy(
    location: GeoPoint,
    approximateZone: ApproximateZone,
  ): Promise<Mission[]> {
    return [...this.store.values()]
      .flatMap((mission) => {
        if (mission.location === null) {
          return [];
        }
        const distanceMeters = haversineDistanceMeters(
          location,
          mission.location,
        );
        return distanceMeters <= approximateZone.radiusMeters
          ? [{ mission, distanceMeters }]
          : [];
      })
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .map(({ mission }) => mission);
  }

  count(): number {
    return this.store.size;
  }
}
