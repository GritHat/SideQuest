import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  type HttpException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';

import {
  AttemptAlreadyExistsError,
  AttemptConcurrentModificationError,
  AttemptError,
  AttemptExpiredError,
  AttemptNotFoundError,
  ForbiddenAttemptActionError,
  InvalidAttemptTransitionError,
  MissionUnavailableError,
  ObjectiveNotFoundError,
  ObjectiveRequiresEvidenceError,
  EvidenceAlreadyReviewedError,
  EvidenceNotFoundError,
  ForbiddenEvidenceVerificationError,
  InvalidEvidenceFeedbackError,
} from '../attempts/domain/attempt.errors.js';
import {
  ForbiddenMissionActionError,
  InvalidMissionTransitionError,
  MissionError,
  MissionNotEditableError,
  MissionNotFoundError,
  MissionValidationError,
} from '../missions/domain/mission.errors.js';

/**
 * The HTTP status of each domain error (manifesto §6). The domain stays free of
 * HTTP; ProblemDetailsFilter writes the result as problem+json. Errors that are
 * not domain errors give undefined and keep their own handling.
 */
export function toHttpException(error: unknown): HttpException | undefined {
  if (error instanceof AttemptError) return attemptToHttp(error);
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

function attemptToHttp(error: AttemptError): HttpException | undefined {
  if (error instanceof AttemptNotFoundError) {
    return new NotFoundException(error.message);
  }
  if (error instanceof ForbiddenAttemptActionError) {
    return new ForbiddenException(error.message);
  }
  if (error instanceof AttemptAlreadyExistsError) {
    // UC-04.1 ext. 6a: the SPA takes the explorer to the attempt they already have.
    return new ConflictException({
      message: error.message,
      extensions: {
        attemptId: error.attemptId,
        acceptedAt: error.acceptedAt.toISOString(),
      },
    });
  }
  if (
    error instanceof MissionUnavailableError ||
    error instanceof InvalidAttemptTransitionError
  ) {
    return new ConflictException(error.message);
  }
  if (error instanceof AttemptExpiredError) {
    // The time is over for good (A-06): the attempt is now EXPIRED.
    return new GoneException(error.message);
  }
  if (error instanceof ObjectiveNotFoundError) {
    return new NotFoundException(error.message);
  }
  if (error instanceof ObjectiveRequiresEvidenceError) {
    return new ConflictException(error.message);
  }
  if (error instanceof EvidenceNotFoundError) {
    return new NotFoundException(error.message);
  }
  if (error instanceof ForbiddenEvidenceVerificationError) {
    return new ForbiddenException(error.message);
  }
  if (error instanceof InvalidEvidenceFeedbackError) {
    return new BadRequestException(error.message);
  }
  if (error instanceof EvidenceAlreadyReviewedError) {
    return new ConflictException(error.message);
  }
  if (error instanceof AttemptConcurrentModificationError) {
    // ADR-06 optimistic concurrency: retry with the same Idempotency-Key
    // (the service replays when the winner used the same key).
    return new ConflictException(error.message);
  }
  return undefined;
}
