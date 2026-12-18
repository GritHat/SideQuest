import { Catch } from '@nestjs/common';
import { ProblemDetailsFilter as BaseProblemDetailsFilter } from '@sidequest/service-kit';

import { toHttpException } from './domain-errors.js';

/** RFC 9457 errors (service-kit) that also map quest's domain errors to their HTTP status. */
@Catch()
export class ProblemDetailsFilter extends BaseProblemDetailsFilter {
  protected override toHttp(thrown: unknown): unknown {
    return toHttpException(thrown) ?? thrown;
  }
}
