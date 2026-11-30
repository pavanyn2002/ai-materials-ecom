import type { Preview } from '@storybook/react-vite';
import '@brand/tokens/fonts.css';
import '@brand/tokens/tokens.css';
import '../src/styles.css';

const preview: Preview = {
  parameters: { layout: 'fullscreen' },
};

export default preview;
