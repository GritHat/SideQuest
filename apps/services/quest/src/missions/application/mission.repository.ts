import type { OutboxMessage } from '../../events/outbox-message.js';
import type { Mission } from '../domain/mission.js';

export const MISSION_REPOSITORY = Symbol('MISSION_REPOSITORY');

export interface MissionRepository {
  findById(id: string): Promise<Mission | null>;
  /**
   * Saves the mission and writes `events` to the outbox in the same
   * transaction (manifesto §3): either both are stored or neither is.
   */
  save(mission: Mission, events?: readonly OutboxMessage[]): Promise<void>;
  delete(id: string): Promise<void>;
}
