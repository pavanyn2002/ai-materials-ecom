// The console's brand and its header's end (TF-UI-03): who is signed in, the theme and signing
// out, shared by the Ops shell and the Settings console. A server component; the theme switch posts without scripts.
import type { Theme } from '../lib/theme';
import { SignOut } from './sign-out';
import { ThemeSwitch } from './theme-switch';

/** Up to two initials for the avatar: "Asha Admin" → "AA". */
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');

export function ConsoleUser({
  name,
  roles,
  userId,
  theme,
}: {
  name: string;
  roles: readonly string[];
  userId: string;
  theme: Theme;
}) {
  return (
    <div className="ms-auto flex shrink-0 items-center gap-3 text-sm">
      <span
        aria-hidden="true"
        className="grid size-8 place-items-center rounded-full bg-brand text-xs font-bold tracking-wide text-on-brand"
      >
        {initials(name)}
      </span>
      <div className="hidden leading-tight md:block">
        <strong className="block font-semibold text-ink">{name}</strong>
        <span className="text-xs text-ink-muted">{roles.join(', ') || 'no roles'}</span>
      </div>
      <ThemeSwitch current={theme} />
      <SignOut userId={userId} />
    </div>
  );
}

/** The console's brand: the tile mark, the product and the console's name. */
export function ConsoleBrand({
  href,
  product,
  area,
}: {
  href: string;
  product: string;
  area: string;
}) {
  return (
    <a
      href={href}
      className="flex items-center gap-2 font-heading text-lg font-bold text-brand-ink"
    >
      <span className="tile-mark" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </span>
      {product}
      <small className="text-xs font-medium tracking-wider text-ink-muted uppercase">{area}</small>
    </a>
  );
}
