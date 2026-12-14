import { Module } from '@nestjs/common';

import { MISSION_REPOSITORY } from '../missions/application/mission.repository.js';
import { MissionsModule } from '../missions/missions.module.js';
import {
  ACCEPT_IDEMPOTENCY_STORE,
  ATTEMPT_MISSION_READER,
  ATTEMPT_REPOSITORY,
} from './application/attempt.repository.js';
import { AttemptsService } from './application/attempts.service.js';
import {
  EVIDENCE_REPOSITORY,
  EVIDENCE_STORAGE_PORT,
} from './application/evidence.repository.js';
import { EvidenceService } from './application/evidence.service.js';
import { EvidenceController } from './evidence.controller.js';
import { PrismaAcceptIdempotencyStore } from './infrastructure/prisma-accept-idempotency.store.js';
import { PrismaAttemptRepository } from './infrastructure/prisma-attempt.repository.js';
import {
  PrismaEvidenceRepository,
  PrismaEvidenceStorageAdapter,
} from './infrastructure/prisma-evidence.repository.js';

@Module({
  imports: [MissionsModule],
  controllers: [EvidenceController],
  providers: [
    AttemptsService,
    EvidenceService,
    { provide: ATTEMPT_REPOSITORY, useClass: PrismaAttemptRepository },
    {
      provide: ACCEPT_IDEMPOTENCY_STORE,
      useClass: PrismaAcceptIdempotencyStore,
    },
    { provide: ATTEMPT_MISSION_READER, useExisting: MISSION_REPOSITORY },
    { provide: EVIDENCE_REPOSITORY, useClass: PrismaEvidenceRepository },
    {
      provide: EVIDENCE_STORAGE_PORT,
      useClass: PrismaEvidenceStorageAdapter,
    },
  ],
  exports: [AttemptsService, EvidenceService],
})
export class AttemptsModule {}
