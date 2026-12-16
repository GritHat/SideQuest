import { Module } from '@nestjs/common';

import { MISSION_REPOSITORY } from '../missions/application/mission.repository.js';
import { MissionsModule } from '../missions/missions.module.js';
import {
  ACCEPT_IDEMPOTENCY_STORE,
  ATTEMPT_MISSION_READER,
  ATTEMPT_REPOSITORY,
} from './application/attempt.repository.js';
import { AttemptsService } from './application/attempts.service.js';
import { AttemptExpirationScheduler } from './attempt-expiration.scheduler.js';
import { AttemptsController } from './attempts.controller.js';
import { PrismaAcceptIdempotencyStore } from './infrastructure/prisma-accept-idempotency.store.js';
import { PrismaAttemptRepository } from './infrastructure/prisma-attempt.repository.js';

@Module({
  imports: [MissionsModule],
  controllers: [AttemptsController],
  providers: [
    AttemptsService,
    AttemptExpirationScheduler,
    { provide: ATTEMPT_REPOSITORY, useClass: PrismaAttemptRepository },
    {
      provide: ACCEPT_IDEMPOTENCY_STORE,
      useClass: PrismaAcceptIdempotencyStore,
    },
    { provide: ATTEMPT_MISSION_READER, useExisting: MISSION_REPOSITORY },
  ],
  exports: [AttemptsService],
})
export class AttemptsModule {}
