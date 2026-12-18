import type * as Types from './attempt.types.js';

export interface Attempt {
  readonly id: string;
  readonly missionId: string;
  readonly explorerId: string;
  readonly status: Types.AttemptStatus;
  readonly acceptedAt: Date;
  readonly deadline: Date | null;
  readonly finishedAt: Date | null;
  readonly updatedAt: Date;
  /// Version of the persisted aggregate this object was loaded from (ADR-06).
  /// `createAttempt` starts at 0; the repository bumps it on every save.
  readonly version: number;
  readonly objectivesProgress: readonly Types.ObjectiveProgress[];
}
