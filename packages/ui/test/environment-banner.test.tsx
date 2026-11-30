// Staging's banner (docs/design/adaptability.md §10.4, R3-39): shown on staging, in the words the
// app gives it; never in production or on a developer's stack.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EnvironmentBanner, showsEnvironmentBanner } from '../src/index';

afterEach(cleanup);

describe('the environment banner', () => {
  it('shows on staging with the app’s words', () => {
    render(<EnvironmentBanner environment="staging" label="Staging — test data" />);
    const banner = screen.getByRole('note');
    expect(banner.textContent).toBe('Staging — test data');
    expect(banner.getAttribute('data-environment')).toBe('staging');
  });

  it('is never shown in production, on a developer’s stack, or without an environment', () => {
    for (const environment of ['production', 'development', undefined] as const) {
      const { container } = render(
        <EnvironmentBanner environment={environment} label="Staging — test data" />,
      );
      expect(container.innerHTML).toBe('');
      cleanup();
    }
    expect(showsEnvironmentBanner('staging')).toBe(true);
    expect(showsEnvironmentBanner('Staging')).toBe(false);
    expect(showsEnvironmentBanner(undefined)).toBe(false);
  });
});
