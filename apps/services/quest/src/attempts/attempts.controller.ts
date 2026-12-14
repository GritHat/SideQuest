import {
  applyDecorators,
  Controller,
  Get,
  Param,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';

import type { AuthUser } from '../auth/jwt-auth.provider.js';
import { AttemptsService } from './application/attempts.service.js';
import { missionParticipantViewSchema } from './schemas/attempt.schemas.js';

const attemptIdSchema = z.uuid();
const objectiveIdSchema = z.uuid();

const Authenticated = () =>
  applyDecorators(
    ApiCookieAuth(),
    ApiUnauthorizedResponse({
      description: 'Missing, invalid or expired access token',
    }),
  );

@ApiTags('Attempts')
@ApiBadRequestResponse({ description: 'Malformed attempt or objective id' })
@Controller('attempts')
export class AttemptsController {
  constructor(private readonly attempts: AttemptsService) {}

  @Get(':attemptId')
  @Authenticated()
  @ApiOperation({ summary: 'Read an attempt and its objective progress (UC-04.2)' })
  @ApiOkResponse({ standardSchema: missionParticipantViewSchema })
  @ApiForbiddenResponse({ description: 'Not the explorer who owns the attempt' })
  @ApiNotFoundResponse({ description: 'No such attempt' })
  getAttempt(
    @CurrentUser() user: AuthUser,
    @Param('attemptId', { schema: attemptIdSchema }) attemptId: string,
  ) {
    return this.attempts.getAttempt(attemptId, user.id);
  }

  @Post(':attemptId/objectives/:objectiveId/complete')
  @Authenticated()
  @ApiOperation({ summary: 'Mark a self-reported objective complete (UC-05.1)' })
  @ApiOkResponse({ standardSchema: missionParticipantViewSchema })
  @ApiConflictResponse({
    description: 'Attempt is not active, expired, or objective requires evidence',
  })
  @ApiForbiddenResponse({ description: 'Not the explorer who owns the attempt' })
  @ApiNotFoundResponse({ description: 'No such attempt or objective' })
  completeObjective(
    @CurrentUser() user: AuthUser,
    @Param('attemptId', { schema: attemptIdSchema }) attemptId: string,
    @Param('objectiveId', { schema: objectiveIdSchema }) objectiveId: string,
  ) {
    return this.attempts.completeObjective(attemptId, objectiveId, user.id);
  }
}