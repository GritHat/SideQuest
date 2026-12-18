export const MISSION_STATUSES = [
  'DRAFT',
  'PUBLISHED',
  'WITHDRAWN',
  'INVALIDATED',
] as const;
export type MissionStatus = (typeof MISSION_STATUSES)[number];

export const MISSION_MODES = ['ORDINARY', 'SECRET_TIMED'] as const;
export type MissionMode = (typeof MISSION_MODES)[number];

export const MISSION_DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;
export type MissionDifficulty = (typeof MISSION_DIFFICULTIES)[number];

export const OBJECTIVE_KINDS = ['SELF_REPORTED', 'EVIDENCE_REQUIRED'] as const;
export type ObjectiveKind = (typeof OBJECTIVE_KINDS)[number];

export const EVIDENCE_FORMATS = ['TEXT', 'IMAGE'] as const;
export type EvidenceFormat = (typeof EVIDENCE_FORMATS)[number];

export const ACTOR_ROLES = ['user', 'moderator', 'admin'] as const;
export type ActorRole = (typeof ACTOR_ROLES)[number];

export const XP_BY_DIFFICULTY: Readonly<Record<MissionDifficulty, number>> = {
  EASY: 60,
  MEDIUM: 120,
  HARD: 200,
};

export const APPROXIMATE_ZONE_RADIUS_METERS = 300 as const;

export const MIN_OBJECTIVE_COUNT = 1 as const;
export const MAX_OBJECTIVE_COUNT = 10 as const;

export const MIN_SECRET_DURATION_MINUTES = 5 as const;
export const MAX_SECRET_DURATION_MINUTES = 240 as const;

export interface GeoPoint {
  readonly lat: number;
  readonly lng: number;
}

export interface ApproximateZone {
  readonly centerLat: number;
  readonly centerLng: number;
  readonly radiusMeters: typeof APPROXIMATE_ZONE_RADIUS_METERS;
}

export interface AvailabilityWindow {
  readonly startsAt: Date | null;
  readonly endsAt: Date | null;
}

export interface Objective {
  readonly id: string;
  readonly order: number;
  readonly title: string;
  readonly description: string;
  readonly kind: ObjectiveKind;
  readonly evidenceFormat: EvidenceFormat | null;
}
