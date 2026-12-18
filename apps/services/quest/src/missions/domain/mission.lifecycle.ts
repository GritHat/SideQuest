import * as Zone from './approximate-zone.js';
import * as Errors from './mission.errors.js';
import type { Mission } from './mission.js';
import * as Types from './mission.types.js';
import {
  validatePublishCompleteness,
  validateStructuralFields,
} from './mission.validation.js';

export interface CreateDraftMissionInput {
  readonly id: string;
  readonly authorId: string;
  readonly title?: string;
  readonly presentation?: string;
  readonly category?: string;
  readonly difficulty: Types.MissionDifficulty;
  readonly mode: Types.MissionMode;
  readonly durationMinutes?: number | null;
  readonly location?: Types.GeoPoint | null;
  readonly availabilityWindow?: Types.AvailabilityWindow;
  readonly equipmentNotes?: string | null;
  readonly objectives?: readonly Types.Objective[];
}

export interface UpdateMissionPatch {
  readonly title?: string;
  readonly presentation?: string;
  readonly category?: string;
  readonly difficulty?: Types.MissionDifficulty;
  readonly mode?: Types.MissionMode;
  readonly durationMinutes?: number | null;
  readonly location?: Types.GeoPoint | null;
  readonly availabilityWindow?: Types.AvailabilityWindow;
  readonly equipmentNotes?: string | null;
  readonly objectives?: readonly Types.Objective[];
}

export function isPubliclyVisible(mission: Mission): boolean {
  return mission.status === 'PUBLISHED';
}

export function assertCanReadForAuthor(
  mission: Mission,
  actorId: string,
  actorRoles: readonly Types.ActorRole[],
): void {
  if (mission.authorId !== actorId && !actorRoles.includes('admin')) {
    throw new Errors.ForbiddenMissionActionError(mission.id, 'read');
  }
}

export function createDraftMission(
  input: CreateDraftMissionInput,
  now: Date,
  zoneOffset: Zone.ZoneOffsetGenerator = Zone.defaultZoneOffsetGenerator,
): Mission {
  const location = input.location ?? null;
  const availabilityWindow: Types.AvailabilityWindow =
    input.availabilityWindow ?? { startsAt: null, endsAt: null };
  const objectives = input.objectives ?? [];

  validateStructuralFields(location, availabilityWindow, objectives);

  const approximateZone =
    input.mode === 'SECRET_TIMED' && location !== null
      ? computeZone(location, zoneOffset)
      : null;

  return {
    id: input.id,
    authorId: input.authorId,
    status: 'DRAFT',
    title: input.title ?? '',
    presentation: input.presentation ?? '',
    category: input.category ?? '',
    difficulty: input.difficulty,
    xp: Types.XP_BY_DIFFICULTY[input.difficulty],
    mode: input.mode,
    durationMinutes: input.durationMinutes ?? null,
    location,
    approximateZone,
    availabilityWindow,
    equipmentNotes: input.equipmentNotes ?? null,
    objectives: [...objectives],
    attemptsCount: 0,
    createdAt: now,
    updatedAt: now,
    publishedAt: null,
    withdrawnAt: null,
    invalidatedAt: null,
    invalidationReason: null,
  };
}

export function updateMission(
  mission: Mission,
  patch: UpdateMissionPatch,
  actorId: string,
  now: Date,
  zoneOffset: Zone.ZoneOffsetGenerator = Zone.defaultZoneOffsetGenerator,
): Mission {
  assertAuthor(mission, actorId, 'update');

  if (
    mission.status !== 'DRAFT' &&
    !(mission.status === 'PUBLISHED' && mission.attemptsCount === 0)
  ) {
    throw new Errors.MissionNotEditableError(
      mission.id,
      `status is ${mission.status} with ${mission.attemptsCount} attempt(s)`,
    );
  }

  const nextMode = patch.mode ?? mission.mode;
  const nextDifficulty = patch.difficulty ?? mission.difficulty;
  const nextLocation =
    patch.location !== undefined ? patch.location : mission.location;
  const nextWindow = patch.availabilityWindow ?? mission.availabilityWindow;
  const nextObjectives = patch.objectives
    ? [...patch.objectives]
    : mission.objectives;

  validateStructuralFields(nextLocation, nextWindow, nextObjectives);

  const nextZone = resolveApproximateZone(
    mission,
    nextMode,
    nextLocation,
    patch.location !== undefined,
    zoneOffset,
  );

  const updated: Mission = {
    ...mission,
    title: patch.title ?? mission.title,
    presentation: patch.presentation ?? mission.presentation,
    category: patch.category ?? mission.category,
    difficulty: nextDifficulty,
    xp: Types.XP_BY_DIFFICULTY[nextDifficulty],
    mode: nextMode,
    durationMinutes:
      patch.durationMinutes !== undefined
        ? patch.durationMinutes
        : mission.durationMinutes,
    location: nextLocation,
    approximateZone: nextZone,
    availabilityWindow: nextWindow,
    equipmentNotes:
      patch.equipmentNotes !== undefined
        ? patch.equipmentNotes
        : mission.equipmentNotes,
    objectives: nextObjectives,
    updatedAt: now,
  };

  if (mission.status === 'PUBLISHED') {
    validatePublishCompleteness(updated);
  }

  return updated;
}

export function publishMission(
  mission: Mission,
  actorId: string,
  now: Date,
  zoneOffset: Zone.ZoneOffsetGenerator = Zone.defaultZoneOffsetGenerator,
): Mission {
  assertAuthor(mission, actorId, 'publish');

  if (mission.status !== 'DRAFT') {
    throw new Errors.InvalidMissionTransitionError(
      mission.id,
      mission.status,
      'publish',
    );
  }

  const approximateZone =
    mission.mode === 'SECRET_TIMED' && mission.location !== null
      ? (mission.approximateZone ?? computeZone(mission.location, zoneOffset))
      : null;

  const published: Mission = {
    ...mission,
    status: 'PUBLISHED',
    xp: Types.XP_BY_DIFFICULTY[mission.difficulty],
    approximateZone,
    publishedAt: now,
    updatedAt: now,
  };

  validateStructuralFields(
    published.location,
    published.availabilityWindow,
    published.objectives,
  );
  validatePublishCompleteness(published);

  return published;
}

export function withdrawMission(
  mission: Mission,
  actorId: string,
  now: Date,
): Mission {
  assertAuthor(mission, actorId, 'withdraw');

  if (mission.status !== 'PUBLISHED') {
    throw new Errors.InvalidMissionTransitionError(
      mission.id,
      mission.status,
      'withdraw',
    );
  }

  return {
    ...mission,
    status: 'WITHDRAWN',
    withdrawnAt: now,
    updatedAt: now,
  };
}

export function invalidateMission(
  mission: Mission,
  actorRoles: readonly Types.ActorRole[],
  reason: string,
  now: Date,
): Mission {
  if (!actorRoles.includes('admin')) {
    throw new Errors.ForbiddenMissionActionError(mission.id, 'invalidate');
  }

  const trimmedReason = reason.trim();
  if (trimmedReason.length === 0) {
    throw new Errors.MissionValidationError([
      { path: 'reason', message: 'Invalidation reason must not be empty' },
    ]);
  }

  if (mission.status !== 'PUBLISHED' && mission.status !== 'WITHDRAWN') {
    throw new Errors.InvalidMissionTransitionError(
      mission.id,
      mission.status,
      'invalidate',
    );
  }

  return {
    ...mission,
    status: 'INVALIDATED',
    invalidationReason: trimmedReason,
    invalidatedAt: now,
    updatedAt: now,
  };
}

export function assertCanDeleteMission(
  mission: Mission,
  actorId: string,
): void {
  assertAuthor(mission, actorId, 'delete');

  if (mission.status !== 'DRAFT') {
    throw new Errors.InvalidMissionTransitionError(
      mission.id,
      mission.status,
      'delete',
    );
  }
}

function assertAuthor(mission: Mission, actorId: string, action: string): void {
  if (actorId !== mission.authorId) {
    throw new Errors.ForbiddenMissionActionError(mission.id, action);
  }
}

function resolveApproximateZone(
  previous: Mission,
  nextMode: Types.MissionMode,
  nextLocation: Types.GeoPoint | null,
  locationProvided: boolean,
  zoneOffset: Zone.ZoneOffsetGenerator,
): Types.ApproximateZone | null {
  if (nextMode !== 'SECRET_TIMED' || nextLocation === null) {
    return null;
  }

  const locationChanged =
    locationProvided && !sameLocation(previous.location, nextLocation);
  const modeBecameSecret = previous.mode !== 'SECRET_TIMED';

  if (
    locationChanged ||
    modeBecameSecret ||
    previous.approximateZone === null
  ) {
    return computeZone(nextLocation, zoneOffset);
  }
  return previous.approximateZone;
}

function computeZone(
  location: Types.GeoPoint,
  zoneOffset: Zone.ZoneOffsetGenerator,
): Types.ApproximateZone {
  const { bearingRad, distanceMeters } = zoneOffset();
  return Zone.computeApproximateZone(location, bearingRad, distanceMeters);
}

function sameLocation(
  a: Types.GeoPoint | null,
  b: Types.GeoPoint | null,
): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.lat === b.lat && a.lng === b.lng;
}
