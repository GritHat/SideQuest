import type { Mission } from '../domain/mission.js';
import { ApproximateZone, GeoPoint } from '../domain/mission.types.js';

export const MISSION_REPOSITORY = Symbol('MISSION_REPOSITORY');

export interface MissionRepository {
  findById(id: string): Promise<Mission | null>;
  save(mission: Mission): Promise<void>;
  delete(id: string): Promise<void>;
  findNearBy(location: GeoPoint, approximateZone: ApproximateZone): Promise<Mission[]>;
}
