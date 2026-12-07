import { defineConfig } from 'vitest/config';

// Integration tests: a real NATS server with JetStream (Testcontainers, or TEST_NATS_URL).
export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['test/**/*.int-spec.ts'],
    globalSetup: ['./test/setup/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
