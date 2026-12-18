import { Global, Module } from '@nestjs/common';

import {
  CLOCK,
  SystemClock,
  ID_GENERATOR,
  UuidV7Generator,
} from '@sidequest/service-kit';

@Global()
@Module({
  providers: [
    { provide: CLOCK, useClass: SystemClock },
    { provide: ID_GENERATOR, useClass: UuidV7Generator },
  ],
  exports: [CLOCK, ID_GENERATOR],
})
export class CommonModule {}
