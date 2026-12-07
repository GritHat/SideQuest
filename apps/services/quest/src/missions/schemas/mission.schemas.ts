import { z } from 'zod';
import type { Mission } from '../domain/mission.js';
import {
  APPROXIMATE_ZONE_RADIUS_METERS,
  EVIDENCE_FORMATS,
  MISSION_DIFFICULTIES,
  MISSION_MODES,
  MISSION_STATUSES,
  OBJECTIVE_KINDS,
} from '../domain/mission.types.js';

export const geoPointSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const approximateZoneSchema = z.object({
  centerLat: z.number().min(-90).max(90),
  centerLng: z.number().min(-180).max(180),
  radiusMeters: z.literal(APPROXIMATE_ZONE_RADIUS_METERS),
});

export const availabilityWindowSchema = z.object({
  startsAt: z.iso.datetime().nullable(),
  endsAt: z.iso.datetime().nullable(),
});

export const objectiveInputSchema = z.object({
  id: z.string().min(1).optional(),
  order: z.number().int().min(1),
  title: z.string().trim().min(1),
  description: z.string().trim().min(1),
  kind: z.enum(OBJECTIVE_KINDS),
  evidenceFormat: z.enum(EVIDENCE_FORMATS).nullable().default(null),
});

export const objectiveViewSchema = z.object({
  id: z.string(),
  order: z.number().int().min(1),
  title: z.string(),
  description: z.string(),
  kind: z.enum(OBJECTIVE_KINDS),
  evidenceFormat: z.enum(EVIDENCE_FORMATS).nullable(),
});

export const createMissionInputSchema = z.object({
  title: z.string().trim().optional(),
  presentation: z.string().trim().optional(),
  category: z.string().trim().optional(),
  difficulty: z.enum(MISSION_DIFFICULTIES),
  mode: z.enum(MISSION_MODES),
  durationMinutes: z.number().int().nullable().optional(),
  location: geoPointSchema.nullable().optional(),
  availabilityWindow: availabilityWindowSchema.optional(),
  equipmentNotes: z.string().trim().nullable().optional(),
  objectives: z.array(objectiveInputSchema).optional(),
});

export type CreateMissionInputDto = z.infer<typeof createMissionInputSchema>;

export const updateMissionInputSchema = createMissionInputSchema.partial();

export type UpdateMissionInputDto = z.infer<typeof updateMissionInputSchema>;

export const invalidateMissionInputSchema = z.object({
  reason: z.string().trim().min(1),
});

export type InvalidateMissionInputDto = z.infer<
  typeof invalidateMissionInputSchema
>;

const publicBaseFields = {
  id: z.string(),
  authorId: z.string(),
  status: z.enum(MISSION_STATUSES),
  title: z.string(),
  presentation: z.string(),
  category: z.string(),
  difficulty: z.enum(MISSION_DIFFICULTIES),
  xp: z.number().int().positive(),
  durationMinutes: z.number().int().nullable(),
  availabilityWindow: availabilityWindowSchema,
  equipmentNotes: z.string().nullable(),
  objectivesCount: z.number().int().min(0),
};

export const missionPublicViewSchema = z.discriminatedUnion('mode', [
  z.object({
    ...publicBaseFields,
    mode: z.literal('ORDINARY'),
    location: geoPointSchema.nullable(),
    objectives: z.array(objectiveViewSchema),
  }),
  z.object({
    ...publicBaseFields,
    mode: z.literal('SECRET_TIMED'),
    approximateZone: approximateZoneSchema.nullable(),
  }),
]);

export type MissionPublicView = z.infer<typeof missionPublicViewSchema>;

export const missionAuthorViewSchema = z.object({
  id: z.string(),
  authorId: z.string(),
  status: z.enum(MISSION_STATUSES),
  title: z.string(),
  presentation: z.string(),
  category: z.string(),
  difficulty: z.enum(MISSION_DIFFICULTIES),
  xp: z.number().int().positive(),
  mode: z.enum(MISSION_MODES),
  durationMinutes: z.number().int().nullable(),
  location: geoPointSchema.nullable(),
  approximateZone: approximateZoneSchema.nullable(),
  availabilityWindow: availabilityWindowSchema,
  equipmentNotes: z.string().nullable(),
  objectives: z.array(objectiveViewSchema),
  attemptsCount: z.number().int().min(0),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  publishedAt: z.iso.datetime().nullable(),
  withdrawnAt: z.iso.datetime().nullable(),
  invalidatedAt: z.iso.datetime().nullable(),
  invalidationReason: z.string().nullable(),
});

export type MissionAuthorView = z.infer<typeof missionAuthorViewSchema>;

function serializeWindow(mission: Mission) {
  return {
    startsAt: mission.availabilityWindow.startsAt?.toISOString() ?? null,
    endsAt: mission.availabilityWindow.endsAt?.toISOString() ?? null,
  };
}

export function toMissionPublicView(mission: Mission): MissionPublicView {
  const base = {
    id: mission.id,
    authorId: mission.authorId,
    status: mission.status,
    title: mission.title,
    presentation: mission.presentation,
    category: mission.category,
    difficulty: mission.difficulty,
    xp: mission.xp,
    durationMinutes: mission.durationMinutes,
    availabilityWindow: serializeWindow(mission),
    equipmentNotes: mission.equipmentNotes,
    objectivesCount: mission.objectives.length,
  };

  if (mission.mode === 'SECRET_TIMED') {
    return missionPublicViewSchema.parse({
      ...base,
      mode: 'SECRET_TIMED',
      approximateZone: mission.approximateZone,
    });
  }

  return missionPublicViewSchema.parse({
    ...base,
    mode: 'ORDINARY',
    location: mission.location,
    objectives: mission.objectives,
  });
}

export function toMissionAuthorView(mission: Mission): MissionAuthorView {
  return missionAuthorViewSchema.parse({
    id: mission.id,
    authorId: mission.authorId,
    status: mission.status,
    title: mission.title,
    presentation: mission.presentation,
    category: mission.category,
    difficulty: mission.difficulty,
    xp: mission.xp,
    mode: mission.mode,
    durationMinutes: mission.durationMinutes,
    location: mission.location,
    approximateZone: mission.approximateZone,
    availabilityWindow: serializeWindow(mission),
    equipmentNotes: mission.equipmentNotes,
    objectives: mission.objectives,
    attemptsCount: mission.attemptsCount,
    createdAt: mission.createdAt.toISOString(),
    updatedAt: mission.updatedAt.toISOString(),
    publishedAt: mission.publishedAt?.toISOString() ?? null,
    withdrawnAt: mission.withdrawnAt?.toISOString() ?? null,
    invalidatedAt: mission.invalidatedAt?.toISOString() ?? null,
    invalidationReason: mission.invalidationReason,
  });
}
