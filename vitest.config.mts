import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Integration tests with postgres in docker
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});