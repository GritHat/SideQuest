import type { ConfigService } from '@nestjs/config';
import { inject } from 'vitest';

import { PrismaService } from '../src/prisma/prisma.service.js';

export function createPrisma(): PrismaService {
  const config = {
    getOrThrow: () => inject('databaseUrl'),
  } as unknown as ConfigService;
  return new PrismaService(config);
}
