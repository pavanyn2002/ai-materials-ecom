// Sign-in, outside the console's shell: one decision on the page, a link to the identity provider.
// In the admin's look (TF-UI-40): a centred white card on the console surface, the mark over
// it. `signin__panel` stays on the card as the theme suite's hook (theme.spec.ts reads its colour).
import type { Metadata } from 'next';
import { Alert, cn, opsCta } from '../../components/ds';
import { runtimeBrand } from '../../lib/brand';

export const metadata: Metadata = { title: 'Sign in' };

const MESSAGES: Record<string, string> = {
  expired: 'Your session ended. Sign in again to continue.',
  not_provisioned: 'This account is not set up for Ops. Ask an admin to add you.',
  domain_not_allowed: 'Sign in with your company account.',
  mfa_required: 'Your account needs two-step verification turned on.',
  email_unverified: 'Your email address is not verified with the identity provider.',
};

/** The mark: four tiles, the second clay (the public site's, ui-direction.md §4). */
// i18n-ignore: class names
const TILES = ['bg-brand-soft', 'bg-clay', 'bg-brand', 'bg-border-strong'];

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; signedOut?: string }>;
}) {
  const brand = await runtimeBrand();
  const { error, signedOut } = await searchParams;
  const message = error ? (MESSAGES[error] ?? 'Sign-in did not complete. Try again.') : null;
  return (
    <main
      data-ds
      className="grid min-h-dvh grid-cols-1 place-items-center bg-page px-4 py-10 text-ink"
    >
      <div className="flex w-full max-w-md flex-col gap-4">
        <p
          aria-hidden="true"
          className="flex items-center gap-2.5 text-sm font-semibold text-ink-muted"
        >
          <span className="inline-grid grid-cols-2 gap-0.5">
            {TILES.map((tile) => (
              <i key={tile} className={cn('size-2 rounded-[2px]', tile)} />
            ))}
          </span>
          {brand.names.product}{' '}
          <small className="text-xs tracking-wider text-brand-ink uppercase">Ops</small>
        </p>
        <div className="signin__panel m-0 flex w-full flex-col gap-4 rounded-container border border-border bg-surface p-6 shadow-xs sm:p-8">
          <div className="flex flex-col gap-1.5">
            <h1 className="m-0 text-2xl leading-tight font-bold tracking-tight text-ink">
              {brand.names.ops}
            </h1>
            <p className="m-0 text-sm leading-relaxed text-ink-muted">
              The internal console for {brand.names.product} staff.
            </p>
          </div>
          {message && <Alert tone="danger">{message}</Alert>}
          {signedOut && !message && (
            <p role="status" className="m-0 text-sm text-ink">
              You are signed out.
            </p>
          )}
          {/* A link, not a form: CSP form-action would also bind every redirect to the IdP. */}
          <a href="/auth/start" className={cn(opsCta('brand', 'lg'), 'min-h-11 w-full')}>
            Sign in with your company account
          </a>
          <p className="m-0 text-xs leading-relaxed text-ink-muted">
            Access is limited to staff provisioned by an admin. Every action is recorded in the
            audit log.
          </p>
        </div>
      </div>
    </main>
  );
}
