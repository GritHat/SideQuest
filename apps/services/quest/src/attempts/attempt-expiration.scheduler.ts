import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';

import { AttemptsService } from './application/attempts.service.js';

const SWEEP_INTERVAL_MS = 60_000;

@Injectable()
export class AttemptExpirationScheduler
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(AttemptExpirationScheduler.name);
  private interval: NodeJS.Timeout | undefined;
  private activeSweep: Promise<void> | undefined;

  constructor(private readonly attempts: AttemptsService) {}

  onApplicationBootstrap(): void {
    void this.sweep();
    this.interval = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
    this.interval.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.interval !== undefined) {
      clearInterval(this.interval);
      this.interval = undefined;
    }
    await this.activeSweep;
  }

  private sweep(): Promise<void> {
    if (this.activeSweep !== undefined) return this.activeSweep;

    this.activeSweep = this.runSweep().finally(() => {
      this.activeSweep = undefined;
    });
    return this.activeSweep;
  }

  private async runSweep(): Promise<void> {
    try {
      const { expiredAttemptIds } =
        await this.attempts.expireOverdueAttempts();
      if (expiredAttemptIds.length > 0) {
        this.logger.log(`Expired ${expiredAttemptIds.length} overdue attempt(s)`);
      }
    } catch (error) {
      this.logger.error(
        'Failed to expire overdue attempts',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}