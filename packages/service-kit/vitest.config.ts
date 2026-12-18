import { defineConfig } from 'vitest/config';

// Unit tests: fast, no network.
export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['src/**/*.spec.ts'],
  },
});
