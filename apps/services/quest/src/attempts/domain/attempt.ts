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
  readonly objectivesProgress: readonly Types.ObjectiveProgress[];
}
