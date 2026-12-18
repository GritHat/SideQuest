import type * as Types from './mission.types.js';

export interface Mission {
  readonly id: string;
  readonly authorId: string;
  readonly status: Types.MissionStatus;
  readonly title: string;
  readonly presentation: string;
  readonly category: string;
  readonly difficulty: Types.MissionDifficulty;
  readonly xp: number;
  readonly mode: Types.MissionMode;
  readonly durationMinutes: number | null;
  readonly location: Types.GeoPoint | null;
  readonly approximateZone: Types.ApproximateZone | null;
  readonly availabilityWindow: Types.AvailabilityWindow;
  readonly equipmentNotes: string | null;
  readonly objectives: readonly Types.Objective[];
  readonly attemptsCount: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly publishedAt: Date | null;
  readonly withdrawnAt: Date | null;
  readonly invalidatedAt: Date | null;
  readonly invalidationReason: string | null;
}
