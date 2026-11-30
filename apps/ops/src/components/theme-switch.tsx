// The theme switch in the Ops shell's and the Settings console's bars (R2-65): three submit
// buttons, the current one pressed. The choice is a cookie for this browser; without JavaScript
// the form still posts and the page comes back in the new theme.
import { cookies } from 'next/headers';
import { config } from '../lib/server';
import { THEME_COOKIE, THEME_MAX_AGE, THEMES, type Theme } from '../lib/theme';

const LABELS: Record<Theme, string> = { system: 'System', light: 'Light', dark: 'Dark' };

async function setTheme(form: FormData) {
  'use server';
  const theme = THEMES.find((t) => t === form.get('theme'));
  // A tampered post keeps the choice there is rather than resetting it to System.
  if (!theme) return;
  (await cookies()).set(THEME_COOKIE, theme, {
    httpOnly: true,
    secure: config().OPS_URL.startsWith('https:'),
    sameSite: 'lax',
    path: '/',
    maxAge: THEME_MAX_AGE,
  });
}

export function ThemeSwitch({ current }: { current: Theme }) {
  return (
    <form action={setTheme} className="theme-switch" role="group" aria-label="Theme">
      {THEMES.map((theme) => (
        <button
          key={theme}
          type="submit"
          name="theme"
          value={theme}
          aria-pressed={theme === current}
          data-label={LABELS[theme]}
        >
          {LABELS[theme]}
        </button>
      ))}
    </form>
  );
}
