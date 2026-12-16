import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import type { AuthUser } from '../auth/jwt-auth.provider.js';
import {
  type LeaderboardQueryDto,
  leaderboardQuerySchema,
  leaderboardViewSchema,
  myLeaderboardPositionSchema,
} from './leaderboard.schemas.js';
import { LeaderboardsService } from './leaderboards.service.js';

/** Public leaderboards (UC-16.1) and the signed-in user's own rank (UC-16.2). */
@ApiTags('Leaderboards')
@Controller('leaderboards')
export class LeaderboardsController {
  constructor(private readonly leaderboards: LeaderboardsService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'Top 50 leaderboard by criterion and period (UC-16.1)',
  })
  @ApiOkResponse({
    standardSchema: leaderboardViewSchema,
    description:
      'Top 50 explorers ranked with ties sharing the same rank (1, 2, 2, 4)',
  })
  @ApiBadRequestResponse({ description: 'Invalid criterion or period' })
  getLeaderboard(
    @Query({ schema: leaderboardQuerySchema }) query: LeaderboardQueryDto,
  ) {
    return this.leaderboards.getLeaderboard(query);
  }

  @Get('me')
  @ApiCookieAuth()
  @ApiOperation({
    summary:
      'Signed-in user position in the selected leaderboard, even outside the top 50 (UC-16.2)',
  })
  @ApiOkResponse({ standardSchema: myLeaderboardPositionSchema })
  @ApiBadRequestResponse({ description: 'Invalid criterion or period' })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid or expired access token',
  })
  getMyPosition(
    @CurrentUser() user: AuthUser,
    @Query({ schema: leaderboardQuerySchema }) query: LeaderboardQueryDto,
  ) {
    return this.leaderboards.getMyPosition(user.id, query);
  }
}
