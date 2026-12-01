import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // A zone far from India: anything that consults the device timezone fails.
    env: { TZ: 'America/New_York' },
    testTimeout: 20_000,
  },
});
