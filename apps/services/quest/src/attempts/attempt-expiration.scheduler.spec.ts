import { afterEach, describe, expect, it, vi } from 'vitest';

import { AttemptsService } from './application/attempts.service.js';
import { AttemptExpirationScheduler } from './attempt-expiration.scheduler.js';

describe('AttemptExpirationScheduler', () => {
  afterEach(() => vi.useRealTimers());

  it('sweeps on startup and periodically until shutdown', async () => {
    vi.useFakeTimers();
    const expireOverdueAttempts = vi.fn().mockResolvedValue({
      expiredAttemptIds: [],
    });
    const scheduler = new AttemptExpirationScheduler({
      expireOverdueAttempts,
    } as unknown as AttemptsService);

    scheduler.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(0);
    expect(expireOverdueAttempts).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(expireOverdueAttempts).toHaveBeenCalledTimes(2);

    scheduler.onApplicationShutdown();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(expireOverdueAttempts).toHaveBeenCalledTimes(2);
  });

  it('does not start a second sweep while one is still running', async () => {
    vi.useFakeTimers();
    let finishSweep!: (value: { expiredAttemptIds: string[] }) => void;
    const expireOverdueAttempts = vi.fn(
      () =>
        new Promise<{ expiredAttemptIds: string[] }>((resolve) => {
          finishSweep = resolve;
        }),
    );
    const scheduler = new AttemptExpirationScheduler({
      expireOverdueAttempts,
    } as unknown as AttemptsService);

    scheduler.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(expireOverdueAttempts).toHaveBeenCalledTimes(1);

    finishSweep({ expiredAttemptIds: [] });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(expireOverdueAttempts).toHaveBeenCalledTimes(2);
    scheduler.onApplicationShutdown();
  });
});