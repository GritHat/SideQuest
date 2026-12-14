import type { OutboxMessage } from '../../events/outbox-message.js';
import type {
  MissionPage,
  MissionRepository,
} from '../application/mission.repository.js';
import type { Mission } from '../domain/mission.js';
import type {
  ListMissionsQueryDto,
  MissionAvailabilityFilter,
} from '../schemas/mission.schemas.js';

export class InMemoryMissionRepository implements MissionRepository {
  private readonly store = new Map<string, Mission>();
  /** Every event saved with a mission, in order: the outbox of the tests. */
  readonly events: OutboxMessage[] = [];

  async findById(id: string): Promise<Mission | null> {
    return this.store.get(id) ?? null;
  }

  async findPublished(
    filters: ListMissionsQueryDto,
    now: Date,
  ): Promise<MissionPage> {
    const query = filters.q?.toLowerCase();
    const category = filters.category?.toLowerCase();
    const nowMs = now.getTime();

    const matched = [...this.store.values()]
      .filter((mission) => {
        if (mission.status !== 'PUBLISHED') return false;
        if (
          query !== undefined &&
          !mission.title.toLowerCase().includes(query) &&
          !mission.presentation.toLowerCase().includes(query)
        ) {
          return false;
        }
        if (
          category !== undefined &&
          mission.category.toLowerCase() !== category
        ) {
          return false;
        }
        if (filters.mode !== undefined && mission.mode !== filters.mode) {
          return false;
        }
        if (
          filters.difficulty !== undefined &&
          mission.difficulty !== filters.difficulty
        ) {
          return false;
        }
        if (filters.hasLocation !== undefined) {
          const located =
            mission.mode === 'SECRET_TIMED'
              ? mission.approximateZone !== null
              : mission.location !== null;
          if (located !== filters.hasLocation) return false;
        }
        return matchesAvailability(mission, filters.availability, nowMs);
      })
      .sort((a, b) => {
        const timeDiff =
          (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0);
        return timeDiff !== 0 ? timeDiff : b.id.localeCompare(a.id);
      });

    return {
      items: matched.slice(filters.offset, filters.offset + filters.limit),
      total: matched.length,
    };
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

function matchesAvailability(
  mission: Mission,
  availability: MissionAvailabilityFilter,
  nowMs: number,
): boolean {
  const { startsAt, endsAt } = mission.availabilityWindow;
  switch (availability) {
    case 'ALL':
      return true;
    case 'AVAILABLE':
      // A-03: t = endsAt is already out of time.
      return (
        (startsAt === null || startsAt.getTime() <= nowMs) &&
        (endsAt === null || endsAt.getTime() > nowMs)
      );
    case 'UPCOMING':
      return startsAt !== null && startsAt.getTime() > nowMs;
    case 'ENDED':
      return endsAt !== null && endsAt.getTime() <= nowMs;
  }
}
