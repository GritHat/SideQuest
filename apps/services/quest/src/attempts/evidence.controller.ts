import {
  applyDecorators,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiGoneResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';

import type { AuthUser } from '../auth/jwt-auth.provider.js';
import { EvidenceService } from './application/evidence.service.js';
import { missionParticipantViewSchema } from './schemas/attempt.schemas.js';
import {
  evidenceListResponseSchema,
  evidenceMutationResponseSchema,
  type ListMissionEvidencesQueryDto,
  listMissionEvidencesQuerySchema,
  type ReviewEvidenceInputDto,
  reviewEvidenceInputSchema,
  type SubmitTextEvidenceInputDto,
  submitTextEvidenceInputSchema,
} from './schemas/evidence.schemas.js';

const uuidSchema = z.uuid();

const Authenticated = () =>
  applyDecorators(
    ApiCookieAuth(),
    ApiUnauthorizedResponse({
      description: 'Missing, invalid or expired access token',
    }),
  );

/**
 * R05 (UC-05.1 – UC-05.5, RD-04, RD-07, ADR-12): objective completion,
 * text/image evidence submission, authorized blob streaming, and review.
 */
@ApiTags('Progress & Evidence')
@ApiBadRequestResponse({ description: 'Malformed id or body' })
@Controller()
export class EvidenceController {
  constructor(private readonly evidences: EvidenceService) {}

  @Post('attempts/:attemptId/objectives/:objectiveId/complete')
  @HttpCode(200)
  @Authenticated()
  @ApiOperation({
    summary: 'Mark a self-reported objective as completed (UC-05.1)',
  })
  @ApiOkResponse({ standardSchema: missionParticipantViewSchema })
  @ApiForbiddenResponse({ description: 'Not the attempt explorer' })
  @ApiNotFoundResponse({ description: 'Attempt or objective not found' })
  @ApiConflictResponse({
    description: 'Objective requires evidence or cannot transition',
  })
  @ApiGoneResponse({ description: 'Attempt has expired (A-03)' })
  completeObjective(
    @CurrentUser() user: AuthUser,
    @Param('attemptId', { schema: uuidSchema }) attemptId: string,
    @Param('objectiveId', { schema: uuidSchema }) objectiveId: string,
  ) {
    return this.evidences.completeObjective({
      attemptId,
      objectiveId,
      actorId: user.id,
    });
  }

  @Post('attempts/:attemptId/objectives/:objectiveId/evidence/text')
  @Authenticated()
  @ApiOperation({
    summary: 'Submit text evidence for an objective (UC-05.2)',
  })
  @ApiCreatedResponse({ standardSchema: evidenceMutationResponseSchema })
  @ApiForbiddenResponse({ description: 'Not the attempt explorer' })
  @ApiNotFoundResponse({ description: 'Attempt or objective not found' })
  @ApiConflictResponse({
    description: 'Objective does not accept evidence in its current state',
  })
  @ApiGoneResponse({ description: 'Attempt has expired (A-03)' })
  @ApiUnprocessableEntityResponse({
    description: 'Wrong evidence format or invalid text content',
  })
  submitTextEvidence(
    @CurrentUser() user: AuthUser,
    @Param('attemptId', { schema: uuidSchema }) attemptId: string,
    @Param('objectiveId', { schema: uuidSchema }) objectiveId: string,
    @Body({ schema: submitTextEvidenceInputSchema })
    input: SubmitTextEvidenceInputDto,
  ) {
    return this.evidences.submitEvidence({
      attemptId,
      objectiveId,
      actorId: user.id,
      payload: { format: 'TEXT', text: input.text },
    });
  }

  @Post('attempts/:attemptId/objectives/:objectiveId/evidence/image')
  @Authenticated()
  @ApiOperation({
    summary:
      'Upload image evidence (<= 5 MiB, JPEG/PNG/WebP) (UC-05.2, ADR-12)',
    description:
      'Send raw image bytes as the request body. Media type is verified strictly from magic bytes.',
  })
  @ApiConsumes(
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/octet-stream',
  )
  @ApiBody({
    schema: { type: 'string', format: 'binary' },
  })
  @ApiCreatedResponse({ standardSchema: evidenceMutationResponseSchema })
  @ApiForbiddenResponse({ description: 'Not the attempt explorer' })
  @ApiNotFoundResponse({ description: 'Attempt or objective not found' })
  @ApiConflictResponse({
    description: 'Objective does not accept evidence in its current state',
  })
  @ApiGoneResponse({ description: 'Attempt has expired (A-03)' })
  @ApiPayloadTooLargeResponse({ description: 'File exceeds 5 MiB (ADR-12)' })
  @ApiUnsupportedMediaTypeResponse({
    description: 'Magic bytes do not match JPEG, PNG, or WebP (ADR-12)',
  })
  submitImageEvidence(
    @CurrentUser() user: AuthUser,
    @Param('attemptId', { schema: uuidSchema }) attemptId: string,
    @Param('objectiveId', { schema: uuidSchema }) objectiveId: string,
    @Req() request: Request,
  ) {
    let data: Uint8Array = new Uint8Array(0);
    if (Buffer.isBuffer(request.body)) {
      data = request.body;
    }
    return this.evidences.submitEvidence({
      attemptId,
      objectiveId,
      actorId: user.id,
      payload: { format: 'IMAGE', data },
    });
  }

  @Get('attempts/:attemptId/evidences')
  @Authenticated()
  @ApiOperation({
    summary: 'List evidences submitted for an attempt',
    description:
      'Accessible to the attempt explorer, mission author, or admins.',
  })
  @ApiOkResponse({ standardSchema: evidenceListResponseSchema })
  @ApiForbiddenResponse({ description: 'Not authorized to view this attempt' })
  @ApiNotFoundResponse({ description: 'Attempt not found' })
  listAttemptEvidences(
    @CurrentUser() user: AuthUser,
    @Param('attemptId', { schema: uuidSchema }) attemptId: string,
  ) {
    return this.evidences.listAttemptEvidences({
      attemptId,
      actorId: user.id,
      actorRoles: user.roles,
    });
  }

  @Get('missions/:missionId/evidences')
  @Authenticated()
  @ApiOperation({
    summary: 'List evidences submitted for a mission (UC-05.3)',
    description: 'Accessible to the mission author or admins (RD-07).',
  })
  @ApiOkResponse({ standardSchema: evidenceListResponseSchema })
  @ApiForbiddenResponse({ description: 'Not the mission author nor an admin' })
  @ApiNotFoundResponse({ description: 'Mission not found' })
  listMissionEvidences(
    @CurrentUser() user: AuthUser,
    @Param('missionId', { schema: uuidSchema }) missionId: string,
    @Query({ schema: listMissionEvidencesQuerySchema })
    query: ListMissionEvidencesQueryDto,
  ) {
    return this.evidences.listMissionEvidences({
      missionId,
      actorId: user.id,
      actorRoles: user.roles,
      pendingOnly: query.pendingOnly,
    });
  }

  @Get('evidences/:evidenceId/blob')
  @Authenticated()
  @ApiOperation({
    summary: 'Download image evidence bytes (ADR-12)',
    description:
      'Accessible only to the attempt explorer, mission author, or admins.',
  })
  @ApiOkResponse({
    description: 'Raw verified image bytes',
    content: {
      'image/jpeg': { schema: { type: 'string', format: 'binary' } },
      'image/png': { schema: { type: 'string', format: 'binary' } },
      'image/webp': { schema: { type: 'string', format: 'binary' } },
    },
  })
  @ApiForbiddenResponse({ description: 'Not authorized to read this blob' })
  @ApiNotFoundResponse({ description: 'Image evidence not found' })
  async getEvidenceBlob(
    @CurrentUser() user: AuthUser,
    @Param('evidenceId', { schema: uuidSchema }) evidenceId: string,
    @Res() response: Response,
  ): Promise<void> {
    const blob = await this.evidences.getEvidenceBlob({
      evidenceId,
      actorId: user.id,
      actorRoles: user.roles,
    });
    response
      .status(200)
      .setHeader('Content-Type', blob.mimeType)
      .setHeader('Content-Length', String(blob.sizeBytes))
      .setHeader('X-Content-Type-Options', 'nosniff')
      .setHeader('Cache-Control', 'private, no-store')
      .send(Buffer.from(blob.data));
  }

  @Post('evidences/:evidenceId/review')
  @HttpCode(200)
  @Authenticated()
  @ApiOperation({
    summary: 'Approve or reject a submitted evidence (UC-05.3, RD-07)',
    description:
      'Only the mission author or an admin may review. Rejecting requires feedback.',
  })
  @ApiOkResponse({ standardSchema: evidenceMutationResponseSchema })
  @ApiForbiddenResponse({ description: 'Not the mission author nor an admin' })
  @ApiNotFoundResponse({ description: 'Evidence not found' })
  @ApiConflictResponse({
    description: 'Evidence already reviewed or attempt already finished',
  })
  @ApiGoneResponse({ description: 'Attempt has expired' })
  @ApiUnprocessableEntityResponse({
    description: 'Feedback required on rejection or too long',
  })
  reviewEvidence(
    @CurrentUser() user: AuthUser,
    @Param('evidenceId', { schema: uuidSchema }) evidenceId: string,
    @Body({ schema: reviewEvidenceInputSchema }) input: ReviewEvidenceInputDto,
  ) {
    return this.evidences.reviewEvidence({
      evidenceId,
      reviewerId: user.id,
      reviewerRoles: user.roles,
      decision: input.decision,
      feedback: input.feedback,
    });
  }
}
