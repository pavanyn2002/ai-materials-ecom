// Storybook for @brand/site-ui (ADR-0025 D7): `pnpm --filter @brand/site-ui storybook` locally,
// `build` in CI. Tailwind CSS 4 compiles storybook/preview.css through its Vite plugin.
import type { StorybookConfig } from '@storybook/react-vite';
import tailwindcss from '@tailwindcss/vite';

const config: StorybookConfig = {
  framework: '@storybook/react-vite',
  stories: ['../src/**/*.stories.tsx'],
  core: { disableTelemetry: true },
  viteFinal: (vite) => ({ ...vite, plugins: [...(vite.plugins ?? []), tailwindcss()] }),
};

export default config;
