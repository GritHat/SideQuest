import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { z } from 'zod';

import type { AuthUser } from '../auth/jwt-auth.provider.js';
import { MissionsService } from './application/missions.service.js';
import {
  type CreateMissionInputDto,
  createMissionInputSchema,
  type InvalidateMissionInputDto,
  invalidateMissionInputSchema,
  type ListMissionsQueryDto,
  listMissionsQuerySchema,
  missionAuthorViewSchema,
  missionPublicPageSchema,
  missionPublicViewSchema,
  type UpdateMissionInputDto,
  updateMissionInputSchema,
} from './schemas/mission.schemas.js';

const missionIdSchema = z.uuid();

/** Every route but the public preview requires a signed-in user (global guard). */
const Authenticated = () =>
  applyDecorators(
    ApiCookieAuth(),
    ApiUnauthorizedResponse({
      description: 'Missing, invalid or expired access token',
    }),
  );

/**
 * R02: authors create, edit, publish and withdraw their missions; admins
 * invalidate them (RD-09). Who may do what is decided by the domain
 * (mission.lifecycle.ts), so the rules hold for every caller, not only HTTP.
 */
@ApiTags('Missions')
@ApiBadRequestResponse({ description: 'Malformed id or body' })
@Controller('missions')
export class MissionsController {
  constructor(private readonly missions: MissionsService) {}

  @Post()
  @Authenticated()
  @ApiOperation({
    summary: 'Create a draft (UC-02.1); the caller is the author',
  })
  @ApiCreatedResponse({ standardSchema: missionAuthorViewSchema })
  @ApiUnprocessableEntityResponse({
    description: 'Breaks a mission rule (e.g. duplicate objective order)',
  })
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createMissionInputSchema }) input: CreateMissionInputDto,
  ) {
    return this.missions.createDraft(user.id, input);
  }

  @Public()
  @Get()
  @ApiOkResponse({ standardSchema: missionPublicPageSchema })
  list(
    @Query({ schema: listMissionsQuerySchema }) query: ListMissionsQueryDto,
  ) {
    return this.missions.listPublished(query);
  }

  @Public()
  @Get(':id')
  @ApiOperation({
    summary: 'Public preview of a published mission (UC-03.4)',
    description:
      'Secret timed missions show neither objectives nor exact location, only the approximate zone.',
  })
  @ApiOkResponse({ standardSchema: missionPublicViewSchema })
  @ApiNotFoundResponse({
    description: 'No published mission with this id (drafts look missing)',
  })
  preview(@Param('id', { schema: missionIdSchema }) id: string) {
    return this.missions.getPreview(id);
  }

  @Get(':id/manage')
  @Authenticated()
  @ApiOperation({
    summary: 'Full mission, objectives and exact location included',
    description: 'For its author and for admins.',
  })
  @ApiOkResponse({ standardSchema: missionAuthorViewSchema })
  @ApiForbiddenResponse({ description: 'Not the author nor an admin' })
  @ApiNotFoundResponse({ description: 'No such mission' })
  manage(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: missionIdSchema }) id: string,
  ) {
    return this.missions.getForAuthor(id, user.id, user.roles);
  }

  @Patch(':id')
  @Authenticated()
  @ApiOperation({
    summary: 'Edit a mission (UC-02.2)',
    description: 'Only the author, and only while the mission is editable.',
  })
  @ApiOkResponse({ standardSchema: missionAuthorViewSchema })
  @ApiForbiddenResponse({ description: 'Not the author' })
  @ApiNotFoundResponse({ description: 'No such mission' })
  @ApiConflictResponse({ description: 'The mission can no longer be edited' })
  @ApiUnprocessableEntityResponse({
    description: 'The change breaks a mission rule',
  })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: missionIdSchema }) id: string,
    @Body({ schema: updateMissionInputSchema }) patch: UpdateMissionInputDto,
  ) {
    return this.missions.update(id, user.id, patch);
  }

  @Delete(':id')
  @Authenticated()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete a draft',
    description: 'Published missions are withdrawn, never deleted (A-09).',
  })
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiForbiddenResponse({ description: 'Not the author' })
  @ApiNotFoundResponse({ description: 'No such mission' })
  @ApiConflictResponse({ description: 'Not a draft' })
  async remove(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: missionIdSchema }) id: string,
  ): Promise<void> {
    await this.missions.deleteDraft(id, user.id);
  }

  @Post(':id/publish')
  @Authenticated()
  @HttpCode(200)
  @ApiOperation({ summary: 'Publish a draft (UC-02.3)' })
  @ApiOkResponse({ standardSchema: missionAuthorViewSchema })
  @ApiForbiddenResponse({ description: 'Not the author' })
  @ApiNotFoundResponse({ description: 'No such mission' })
  @ApiConflictResponse({ description: 'Not a draft' })
  @ApiUnprocessableEntityResponse({
    description: 'Incomplete for publication (e.g. no objectives)',
  })
  publish(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: missionIdSchema }) id: string,
  ) {
    return this.missions.publish(id, user.id);
  }

  @Post(':id/withdraw')
  @Authenticated()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Withdraw a published mission (UC-02.4, RD-08)',
    description: 'No new attempts; attempts in progress go on.',
  })
  @ApiOkResponse({ standardSchema: missionAuthorViewSchema })
  @ApiForbiddenResponse({ description: 'Not the author' })
  @ApiNotFoundResponse({ description: 'No such mission' })
  @ApiConflictResponse({ description: 'Not published' })
  withdraw(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: missionIdSchema }) id: string,
  ) {
    return this.missions.withdraw(id, user.id);
  }

  @Post(':id/invalidate')
  @Authenticated()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Invalidate a mission, with a reason (UC-01.8, RD-09)',
    description: 'Admins only.',
  })
  @ApiOkResponse({ standardSchema: missionAuthorViewSchema })
  @ApiForbiddenResponse({ description: 'Not an admin' })
  @ApiNotFoundResponse({ description: 'No such mission' })
  @ApiConflictResponse({ description: 'Neither published nor withdrawn' })
  invalidate(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: missionIdSchema }) id: string,
    @Body({ schema: invalidateMissionInputSchema })
    { reason }: InvalidateMissionInputDto,
  ) {
    return this.missions.invalidate(id, user.roles, reason);
  }
}
