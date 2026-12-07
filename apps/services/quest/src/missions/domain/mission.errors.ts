import type { MissionStatus } from './mission.types.js';

export type MissionErrorCode =
  | 'MISSION_NOT_FOUND'
  | 'FORBIDDEN_MISSION_ACTION'
  | 'MISSION_NOT_EDITABLE'
  | 'INVALID_MISSION_TRANSITION'
  | 'MISSION_VALIDATION_ERROR';

export interface MissionValidationIssue {
  readonly path: string;
  readonly message: string;
}

export abstract class MissionError extends Error {
  abstract readonly code: MissionErrorCode;

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class MissionNotFoundError extends MissionError {
  readonly code = 'MISSION_NOT_FOUND' as const;

  constructor(missionId: string) {
    super(`Mission "${missionId}" not found`);
  }
}

export class ForbiddenMissionActionError extends MissionError {
  readonly code = 'FORBIDDEN_MISSION_ACTION' as const;

  constructor(missionId: string, action: string) {
    super(`Forbidden to perform "${action}" on mission "${missionId}"`);
  }
}

export class MissionNotEditableError extends MissionError {
  readonly code = 'MISSION_NOT_EDITABLE' as const;

  constructor(missionId: string, reason?: string) {
    super(
      reason
        ? `Mission "${missionId}" is not editable: ${reason}`
        : `Mission "${missionId}" is not editable`,
    );
  }
}

export class InvalidMissionTransitionError extends MissionError {
  readonly code = 'INVALID_MISSION_TRANSITION' as const;

  constructor(missionId: string, fromStatus: MissionStatus, action: string) {
    super(
      `Mission "${missionId}" cannot perform "${action}" from status ${fromStatus}`,
    );
  }
}

export class MissionValidationError extends MissionError {
  readonly code = 'MISSION_VALIDATION_ERROR' as const;
  readonly issues: readonly MissionValidationIssue[];

  constructor(
    issues: readonly MissionValidationIssue[],
    message = `Mission validation failed with ${issues.length} issue(s)`,
  ) {
    super(message);
    this.issues = issues;
  }
}
