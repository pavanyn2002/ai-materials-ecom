import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'jsdom',
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      exclude: ['src/**/*.stories.tsx'],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
