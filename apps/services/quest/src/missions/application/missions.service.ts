import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.js';
import { ID_GENERATOR, type IdGenerator } from '../../common/id-generator.js';
import {
  defaultZoneOffsetGenerator,
  type ZoneOffsetGenerator,
} from '../domain/approximate-zone.js';
import { MissionNotFoundError } from '../domain/mission.errors.js';
import type { Mission } from '../domain/mission.js';
import {
  assertCanDeleteMission,
  assertCanReadForAuthor,
  createDraftMission,
  invalidateMission,
  isPubliclyVisible,
  publishMission,
  updateMission,
  withdrawMission,
} from '../domain/mission.lifecycle.js';
import type {
  ActorRole,
  AvailabilityWindow,
  Objective,
} from '../domain/mission.types.js';
import {
  ListMissionsQueryDto,
  MissionPublicPage,
  toMissionAuthorView,
  toMissionPublicView,
  type CreateMissionInputDto,
  type MissionAuthorView,
  type MissionPublicView,
  type UpdateMissionInputDto,
} from '../schemas/mission.schemas.js';
import { missionPublished, missionWithdrawn } from './mission-events.js';
import {
  MISSION_REPOSITORY,
  type MissionRepository,
} from './mission.repository.js';

export const ZONE_OFFSET_GENERATOR = Symbol('ZONE_OFFSET_GENERATOR');

@Injectable()
export class MissionsService {
  private readonly zoneOffset: ZoneOffsetGenerator;

  constructor(
    @Inject(MISSION_REPOSITORY)
    private readonly repository: MissionRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ID_GENERATOR) private readonly idGenerator: IdGenerator,
    @Optional()
    @Inject(ZONE_OFFSET_GENERATOR)
    zoneOffset?: ZoneOffsetGenerator,
  ) {
    this.zoneOffset = zoneOffset ?? defaultZoneOffsetGenerator;
  }

  async createDraft(
    authorId: string,
    input: CreateMissionInputDto,
  ): Promise<MissionAuthorView> {
    const mission = createDraftMission(
      {
        id: this.idGenerator.next(),
        authorId,
        title: input.title,
        presentation: input.presentation,
        category: input.category,
        difficulty: input.difficulty,
        mode: input.mode,
        durationMinutes: input.durationMinutes,
        location: input.location,
        availabilityWindow: parseWindow(input.availabilityWindow),
        equipmentNotes: input.equipmentNotes,
        objectives: input.objectives?.map((o) => this.toObjective(o)),
      },
      this.clock.now(),
      this.zoneOffset,
    );

    await this.repository.save(mission);
    return toMissionAuthorView(mission);
  }

  async update(
    missionId: string,
    actorId: string,
    patch: UpdateMissionInputDto,
  ): Promise<MissionAuthorView> {
    const current = await this.requireMission(missionId);
    const updated = updateMission(
      current,
      {
        title: patch.title,
        presentation: patch.presentation,
        category: patch.category,
        difficulty: patch.difficulty,
        mode: patch.mode,
        durationMinutes: patch.durationMinutes,
        location: patch.location,
        availabilityWindow: parseWindow(patch.availabilityWindow),
        equipmentNotes: patch.equipmentNotes,
        objectives: patch.objectives?.map((o) => this.toObjective(o)),
      },
      actorId,
      this.clock.now(),
      this.zoneOffset,
    );

    await this.repository.save(updated);
    return toMissionAuthorView(updated);
  }

  async deleteDraft(missionId: string, actorId: string): Promise<void> {
    const mission = await this.requireMission(missionId);
    assertCanDeleteMission(mission, actorId);
    await this.repository.delete(mission.id);
  }

  async publish(
    missionId: string,
    actorId: string,
  ): Promise<MissionAuthorView> {
    const current = await this.requireMission(missionId);
    const published = publishMission(
      current,
      actorId,
      this.clock.now(),
      this.zoneOffset,
    );
    await this.repository.save(published, [missionPublished(published)]);
    return toMissionAuthorView(published);
  }

  async withdraw(
    missionId: string,
    actorId: string,
  ): Promise<MissionAuthorView> {
    const current = await this.requireMission(missionId);
    const withdrawn = withdrawMission(current, actorId, this.clock.now());
    await this.repository.save(withdrawn, [missionWithdrawn(withdrawn)]);
    return toMissionAuthorView(withdrawn);
  }

  async invalidate(
    missionId: string,
    actorRoles: readonly ActorRole[],
    reason: string,
  ): Promise<MissionAuthorView> {
    const current = await this.requireMission(missionId);
    const invalidated = invalidateMission(
      current,
      actorRoles,
      reason,
      this.clock.now(),
    );
    // RD-09 notifies through quest.attempt.invalidated.v1, one per attempt of
    // the mission: it needs the attempts, so it lands with their persistence.
    await this.repository.save(invalidated);
    return toMissionAuthorView(invalidated);
  }

  /**
   * Public preview (UC-03.4, UC-04.1 ext. 2a1): non-PUBLISHED missions
   * return the exact same MissionNotFoundError so their existence is not leaked.
   */
  async getPreview(missionId: string): Promise<MissionPublicView> {
    const mission = await this.repository.findById(missionId);
    if (mission === null || !isPubliclyVisible(mission)) {
      throw new MissionNotFoundError(missionId);
    }
    return toMissionPublicView(mission);
  }

  async getForAuthor(
    missionId: string,
    actorId: string,
    actorRoles: readonly ActorRole[],
  ): Promise<MissionAuthorView> {
    const mission = await this.requireMission(missionId);
    assertCanReadForAuthor(mission, actorId, actorRoles);
    return toMissionAuthorView(mission);
  }

  async listPublished(query: ListMissionsQueryDto): Promise<MissionPublicPage> {
    const published = await this.repository.findPublished(
      query,
      this.clock.now(),
    );
    return {
      items: published.items.map(toMissionPublicView),
      total: published.total,
    };
  }

  private async requireMission(missionId: string): Promise<Mission> {
    const mission = await this.repository.findById(missionId);
    if (mission === null) {
      throw new MissionNotFoundError(missionId);
    }
    return mission;
  }

  private toObjective(
    input: NonNullable<CreateMissionInputDto['objectives']>[number],
  ): Objective {
    return {
      id: this.idGenerator.next(),
      order: input.order,
      title: input.title,
      description: input.description,
      kind: input.kind,
      evidenceFormat: input.evidenceFormat,
    };
  }
}

function parseWindow(
  window: CreateMissionInputDto['availabilityWindow'],
): AvailabilityWindow | undefined {
  if (window === undefined) {
    return undefined;
  }
  return {
    startsAt: window.startsAt !== null ? new Date(window.startsAt) : null,
    endsAt: window.endsAt !== null ? new Date(window.endsAt) : null,
  };
}
