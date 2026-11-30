// Storybook for @brand/ui (R0-01): `pnpm --filter @brand/ui storybook` locally, `build` in CI.
import type { StorybookConfig } from '@storybook/react-vite';

const config: StorybookConfig = {
  framework: '@storybook/react-vite',
  stories: ['../src/**/*.stories.tsx'],
  core: { disableTelemetry: true },
};

export default config;
