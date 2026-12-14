import { HttpStatus } from '@nestjs/common';

import {
  AttemptAlreadyExistsError,
  AttemptExpiredError,
  AttemptNotFoundError,
  ForbiddenAttemptActionError,
  InvalidAttemptTransitionError,
  MissionUnavailableError,
  ObjectiveNotFoundError,
  ObjectiveRequiresEvidenceError,
} from '../attempts/domain/attempt.errors.js';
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
  ])('maps %s to %i', (error, status) => {
    const http = toHttpException(error);
    expect(http?.getStatus()).toBe(status);
    expect(http?.message).toBe(error.message);
  });

  it.each([
    [new AttemptNotFoundError('a-1'), HttpStatus.NOT_FOUND],
    [new ForbiddenAttemptActionError('a-1', 'abandon'), HttpStatus.FORBIDDEN],
    [new MissionUnavailableError('m-1', 'window ended'), HttpStatus.CONFLICT],
    [
      new InvalidAttemptTransitionError('a-1', 'ABANDONED', 'abandon'),
      HttpStatus.CONFLICT,
    ],
    [new AttemptExpiredError('a-1'), HttpStatus.GONE],
    [new ObjectiveNotFoundError('o-1'), HttpStatus.NOT_FOUND],
    [new ObjectiveRequiresEvidenceError('o-1'), HttpStatus.CONFLICT],
  ])('maps %s to %i', (error, status) => {
    expect(toHttpException(error)?.getStatus()).toBe(status);
  });

  it('points a duplicate acceptance to the existing attempt (A-02)', () => {
    const http = toHttpException(
      new AttemptAlreadyExistsError(
        'm-1',
        'a-1',
        new Date('2026-12-13T10:00:00.000Z'),
      ),
    );
    expect(http?.getStatus()).toBe(HttpStatus.CONFLICT);
    expect(http?.getResponse()).toMatchObject({
      extensions: { attemptId: 'a-1', acceptedAt: '2026-12-13T10:00:00.000Z' },
    });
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
