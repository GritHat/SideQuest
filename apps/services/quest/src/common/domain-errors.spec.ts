import { HttpStatus } from '@nestjs/common';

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
