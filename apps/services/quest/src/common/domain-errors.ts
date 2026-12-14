import {
  ConflictException,
  ForbiddenException,
  GoneException,
  type HttpException,
  NotFoundException,
  PayloadTooLargeException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';

import {
  AttemptAlreadyExistsError,
  AttemptError,
  AttemptExpiredError,
  AttemptNotFoundError,
  ForbiddenAttemptActionError,
  InvalidAttemptTransitionError,
  MissionUnavailableError,
} from '../attempts/domain/attempt.errors.js';
import {
  EvidenceAlreadyReviewedError,
  EvidenceError,
  EvidenceFileTooLargeError,
  EvidenceNotFoundError,
  EvidenceNotRequiredError,
  EvidenceRequiredError,
  InvalidEvidenceContentError,
  InvalidObjectiveProgressTransitionError,
  ObjectiveNotFoundError,
  ReviewFeedbackRequiredError,
  UnsupportedEvidenceMediaTypeError,
} from '../attempts/domain/evidence.errors.js';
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
  if (error instanceof MissionError) {
    return mapMissionError(error);
  }
  if (error instanceof AttemptError) {
    return mapAttemptError(error);
  }
  if (error instanceof EvidenceError) {
    return mapEvidenceError(error);
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    error.type === 'entity.too.large'
  ) {
    return new PayloadTooLargeException('Payload exceeds maximum allowed size');
  }
  return undefined;
}

function mapMissionError(error: MissionError): HttpException | undefined {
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

function mapAttemptError(error: AttemptError): HttpException | undefined {
  if (error instanceof AttemptNotFoundError) {
    return new NotFoundException(error.message);
  }
  if (error instanceof ForbiddenAttemptActionError) {
    return new ForbiddenException(error.message);
  }
  if (error instanceof AttemptExpiredError) {
    return new GoneException(error.message);
  }
  if (
    error instanceof MissionUnavailableError ||
    error instanceof AttemptAlreadyExistsError ||
    error instanceof InvalidAttemptTransitionError
  ) {
    return new ConflictException(error.message);
  }
  return undefined;
}

function mapEvidenceError(error: EvidenceError): HttpException | undefined {
  if (
    error instanceof ObjectiveNotFoundError ||
    error instanceof EvidenceNotFoundError
  ) {
    return new NotFoundException(error.message);
  }
  if (
    error instanceof InvalidObjectiveProgressTransitionError ||
    error instanceof EvidenceRequiredError ||
    error instanceof EvidenceNotRequiredError ||
    error instanceof EvidenceAlreadyReviewedError
  ) {
    return new ConflictException(error.message);
  }
  if (
    error instanceof InvalidEvidenceContentError ||
    error instanceof ReviewFeedbackRequiredError
  ) {
    return new UnprocessableEntityException(error.message);
  }
  if (error instanceof EvidenceFileTooLargeError) {
    return new PayloadTooLargeException(error.message);
  }
  if (error instanceof UnsupportedEvidenceMediaTypeError) {
    return new UnsupportedMediaTypeException(error.message);
  }
  return undefined;
}
