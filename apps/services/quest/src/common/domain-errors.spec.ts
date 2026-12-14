import { HttpStatus } from '@nestjs/common';

import {
  AttemptExpiredError,
  AttemptNotFoundError,
  ForbiddenAttemptActionError,
  InvalidAttemptTransitionError,
} from '../attempts/domain/attempt.errors.js';
import {
  EvidenceAlreadyReviewedError,
  EvidenceFileTooLargeError,
  EvidenceNotFoundError,
  EvidenceRequiredError,
  InvalidEvidenceContentError,
  ObjectiveNotFoundError,
  ReviewFeedbackRequiredError,
  UnsupportedEvidenceMediaTypeError,
} from '../attempts/domain/evidence.errors.js';
import {
  ForbiddenMissionActionError,
  InvalidMissionTransitionError,
  MissionNotEditableError,
  MissionNotFoundError,
  MissionValidationError,
} from '../missions/domain/mission.errors.js';
import { toHttpException } from './domain-errors.js';

describe('toHttpException', () => {
  it.each([
    [new MissionNotFoundError('m-1'), HttpStatus.NOT_FOUND],
    [new ForbiddenMissionActionError('m-1', 'publish'), HttpStatus.FORBIDDEN],
    [new MissionNotEditableError('m-1'), HttpStatus.CONFLICT],
    [
      new InvalidMissionTransitionError('m-1', 'DRAFT', 'withdraw'),
      HttpStatus.CONFLICT,
    ],
    [new AttemptNotFoundError('a-1'), HttpStatus.NOT_FOUND],
    [new ForbiddenAttemptActionError('a-1', 'review'), HttpStatus.FORBIDDEN],
    [new AttemptExpiredError('a-1'), HttpStatus.GONE],
    [
      new InvalidAttemptTransitionError('a-1', 'SUCCEEDED', 'abandon'),
      HttpStatus.CONFLICT,
    ],
    [new ObjectiveNotFoundError('a-1', 'o-1'), HttpStatus.NOT_FOUND],
    [new EvidenceNotFoundError('e-1'), HttpStatus.NOT_FOUND],
    [new EvidenceRequiredError('a-1', 'o-1'), HttpStatus.CONFLICT],
    [new EvidenceAlreadyReviewedError('e-1'), HttpStatus.CONFLICT],
    [new InvalidEvidenceContentError('empty'), HttpStatus.UNPROCESSABLE_ENTITY],
    [new ReviewFeedbackRequiredError('e-1'), HttpStatus.UNPROCESSABLE_ENTITY],
    [
      new EvidenceFileTooLargeError(6_000_000, 5_242_880),
      HttpStatus.PAYLOAD_TOO_LARGE,
    ],
    [
      new UnsupportedEvidenceMediaTypeError('bad magic'),
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    ],
  ])('maps %s to %i', (error, status) => {
    const http = toHttpException(error);
    expect(http?.getStatus()).toBe(status);
    expect(http?.message).toBe(error.message);
  });

  it('maps a validation error to 422 with its issues', () => {
    const issues = [{ path: 'objectives', message: 'At least one objective' }];
    const http = toHttpException(new MissionValidationError(issues));
    expect(http?.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(http?.getResponse()).toMatchObject({ errors: issues });
  });

  it('leaves other errors alone', () => {
    expect(toHttpException(new Error('boom'))).toBeUndefined();
    expect(toHttpException('not an error')).toBeUndefined();
  });
});
