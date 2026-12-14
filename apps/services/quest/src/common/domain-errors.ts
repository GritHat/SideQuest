import {
  ConflictException,
  ForbiddenException,
  type HttpException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';

import {
  ForbiddenMissionActionError,
  InvalidMissionTransitionError,
  MissionError,
  MissionNotEditableError,
  MissionNotFoundError,
  MissionValidationError,
} from '../missions/domain/mission.errors.js';
import {
  AttemptError,
  AttemptExpiredError,
  AttemptNotFoundError,
  ForbiddenAttemptActionError,
  InvalidAttemptTransitionError,
  ObjectiveNotFoundError,
  ObjectiveRequiresEvidenceError,
} from '../attempts/domain/attempt.errors.js';

/**
 * The HTTP status of each domain error (manifesto §6). The domain stays free of
 * HTTP; ProblemDetailsFilter writes the result as problem+json. Errors that are
 * not domain errors give undefined and keep their own handling.
 */
export function toHttpException(error: unknown): HttpException | undefined {
  if (error instanceof AttemptError) {
    if (error instanceof AttemptNotFoundError || error instanceof ObjectiveNotFoundError) {
      return new NotFoundException(error.message);
    }
    if (error instanceof ForbiddenAttemptActionError) {
      return new ForbiddenException(error.message);
    }
    if (
      error instanceof AttemptExpiredError ||
      error instanceof InvalidAttemptTransitionError ||
      error instanceof ObjectiveRequiresEvidenceError
    ) {
      return new ConflictException(error.message);
    }
  }
  if (!(error instanceof MissionError)) return undefined;
  if (error instanceof MissionNotFoundError) {
    return new NotFoundException(error.message);
  }
  if (error instanceof ForbiddenMissionActionError) {
    return new ForbiddenException(error.message);
  }
  if (
    error instanceof MissionNotEditableError ||
    error instanceof InvalidMissionTransitionError
  ) {
    // The request is valid, the mission's current state does not allow it.
    return new ConflictException(error.message);
  }
  if (error instanceof MissionValidationError) {
    // Well-formed input that breaks a mission rule (e.g. publishing without objectives).
    return new UnprocessableEntityException({
      message: error.message,
      errors: [...error.issues],
    });
  }
  return undefined;
}
