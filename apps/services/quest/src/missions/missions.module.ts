import { Module } from '@nestjs/common';

import { MISSION_REPOSITORY } from './application/mission.repository.js';
import { MissionsService } from './application/missions.service.js';
import { PrismaMissionRepository } from './infrastructure/prisma-mission.repository.js';
import { MissionsController } from './missions.controller.js';

@Module({
  controllers: [MissionsController],
  providers: [
    MissionsService,
    // Ports & adapters: the service depends on the MissionRepository port,
    // this binding picks the Postgres adapter (PrismaModule is global, so
    // PrismaService is injectable here without importing it).
    { provide: MISSION_REPOSITORY, useClass: PrismaMissionRepository },
  ],
  exports: [MissionsService, MISSION_REPOSITORY],
})
export class MissionsModule {}
