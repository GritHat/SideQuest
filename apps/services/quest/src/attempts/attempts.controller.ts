import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiGoneResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';

import type { AuthUser } from '../auth/jwt-auth.provider.js';
import { AttemptsService } from './application/attempts.service.js';
import {
  idempotencyKeySchema,
  type ListMyAttemptsQueryDto,
  listMyAttemptsQuerySchema,
  MAX_IDEMPOTENCY_KEY_LENGTH,
  missionParticipantPageSchema,
  missionParticipantViewSchema,
  evidenceReviewInputSchema,
  type EvidenceReviewInputDto,
} from './schemas/attempt.schemas.js';

const uuidSchema = z.uuid();

/**
 * Every route requires a signed-in user (global guard), declared once at class
 * level; whether the caller may act on the attempt is decided by the domain.
 */
@ApiTags('Attempts')
@ApiCookieAuth()
@ApiUnauthorizedResponse({
  description: 'Missing, invalid or expired access token',
})
@ApiBadRequestResponse({ description: 'Malformed id or Idempotency-Key' })
@Controller()
export class AttemptsController {
  constructor(private readonly attempts: AttemptsService) {}

  @Post('missions/:missionId/accept')
  @ApiOperation({
    summary: 'Accept a published mission (UC-04.1)',
    description:
      'Reveals objectives and exact location and starts the timer of secret timed missions. ' +
      'A retry with the same Idempotency-Key returns the same attempt without restarting the timer (RNF-07).',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: `Client-chosen key, 1–${MAX_IDEMPOTENCY_KEY_LENGTH} characters, reused on retries`,
  })
  @ApiCreatedResponse({ standardSchema: missionParticipantViewSchema })
  @ApiConflictResponse({
    description:
      'The mission cannot be accepted (not published, own mission, outside its window), ' +
      'or the caller already has an attempt: then `attemptId` and `acceptedAt` point to it (A-02)',
  })
  accept(
    @CurrentUser() user: AuthUser,
    @Param('missionId', { schema: uuidSchema }) missionId: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.attempts.acceptMission({
      missionId,
      explorerId: user.id,
      idempotencyKey: parseIdempotencyKey(idempotencyKey),
    });
  }

  @Get('attempts/me')
  @ApiOperation({
    summary: "List the signed-in explorer's own attempts (UC-04.2, UC-06.1)",
    description:
      'Newest accepted first, paginated with limit/offset and optional status filter. ' +
      'Overdue attempts are reconciled as EXPIRED on read (A-06).',
  })
  @ApiOkResponse({ standardSchema: missionParticipantPageSchema })
  listMine(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listMyAttemptsQuerySchema }) query: ListMyAttemptsQueryDto,
  ) {
    return this.attempts.listForExplorer(user.id, query);
  }

  @Get('attempts/:id')
  @ApiOperation({
    summary:
      'Read an attempt with the server-authoritative countdown (UC-04.2)',
    description:
      '`serverNow` and `remainingMs` come from the server clock (RNF-06); ' +
      'an attempt past its deadline is recorded as EXPIRED on read (A-06).',
  })
  @ApiOkResponse({ standardSchema: missionParticipantViewSchema })
  @ApiForbiddenResponse({ description: 'Not the explorer of this attempt' })
  @ApiNotFoundResponse({ description: 'No such attempt' })
  get(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidSchema }) id: string,
  ) {
    return this.attempts.getAttempt(id, user.id);
  }

  @Post('attempts/:attemptId/objectives/:objectiveId/complete')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark a self-reported objective complete (UC-05.1)',
  })
  @ApiOkResponse({ standardSchema: missionParticipantViewSchema })
  @ApiConflictResponse({
    description: 'Attempt is not active or objective requires evidence',
  })
  @ApiGoneResponse({ description: 'The attempt deadline has passed' })
  @ApiForbiddenResponse({
    description: 'Not the explorer who owns the attempt',
  })
  @ApiNotFoundResponse({ description: 'No such attempt or objective' })
  completeObjective(
    @CurrentUser() user: AuthUser,
    @Param('attemptId', { schema: uuidSchema }) attemptId: string,
    @Param('objectiveId', { schema: uuidSchema }) objectiveId: string,
  ) {
    return this.attempts.completeObjective(attemptId, objectiveId, user.id);
  }

  @Post('attempts/:id/abandon')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Abandon an attempt for good, with no XP (UC-05.4, A-05)',
  })
  @ApiOkResponse({ standardSchema: missionParticipantViewSchema })
  @ApiForbiddenResponse({ description: 'Not the explorer of this attempt' })
  @ApiNotFoundResponse({ description: 'No such attempt' })
  @ApiConflictResponse({ description: 'The attempt is already finished' })
  @ApiGoneResponse({
    description: 'The deadline has passed: the attempt is now EXPIRED',
  })
  abandon(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidSchema }) id: string,
  ) {
    return this.attempts.abandon(id, user.id);
  }

  @Post('attempts/:attemptId/evidence/:evidenceId/review')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Approve or reject submitted evidence (UC-05.3)',
    description:
      'A retry with the same Idempotency-Key returns the outcome of the first review instead of a conflict (RNF-07).',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: `Client-chosen key, 1–${MAX_IDEMPOTENCY_KEY_LENGTH} characters, reused on retries`,
  })
  @ApiOkResponse({ standardSchema: missionParticipantViewSchema })
  @ApiForbiddenResponse({
    description:
      'The caller is neither the mission author nor an admin, or is trying to verify their own evidence',
  })
  @ApiNotFoundResponse({
    description: 'No such attempt or evidence submission',
  })
  @ApiConflictResponse({
    description:
      'Evidence was already reviewed, the attempt is not IN_REVIEW, or the mission is invalidated',
  })
  @ApiBadRequestResponse({
    description:
      'Rejected evidence requires feedback up to 500 characters, or the input is malformed',
  })
  reviewEvidence(
    @CurrentUser() user: AuthUser,
    @Param('attemptId', { schema: uuidSchema }) attemptId: string,
    @Param('evidenceId', { schema: uuidSchema }) evidenceId: string,
    @Body({ schema: evidenceReviewInputSchema }) input: EvidenceReviewInputDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.attempts.reviewEvidence(
      attemptId,
      evidenceId,
      user.id,
      user.roles,
      input.decision,
      input.feedback ?? null,
      parseIdempotencyKey(idempotencyKey),
    );
  }
}

/** An invalid key is the client's mistake (400), not a server error. */
function parseIdempotencyKey(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const parsed = idempotencyKeySchema.safeParse(raw);
  if (!parsed.success) {
    throw new BadRequestException({
      message: 'Validation failed',
      errors: [
        {
          path: 'Idempotency-Key',
          message: `Must be 1–${MAX_IDEMPOTENCY_KEY_LENGTH} characters`,
        },
      ],
    });
  }
  return parsed.data;
}
