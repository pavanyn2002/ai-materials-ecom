// Which business this session works for: the user's seller organisations, or a new one. A person
// can run more than one business; Seller Hub always acts for exactly one (S1). Invitations to a
// seller business come first, since an invitee with no business lands here (R2-30). In the brand's
// look (TF-UI-40): one white panel, each business a row with its way in, a new one folded below.
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import {
  Disclosure,
  Done,
  FIELD,
  GATE,
  GATE_PANEL,
  GATE_TITLE,
  GateMark,
  HINT,
  HUB_CONTROL,
  Muted,
  NotDone,
  cn,
  hubCta,
} from '../../components/ds';
import { InvitationList } from '../../components/invitations';
import { SignOut } from '../../components/sign-out';
import { sellerInvitationsOf } from '../../lib/api';
import { errorText, noticeText } from '../../lib/messages';
import { safeNext } from '../../lib/paths';
import { currentUser } from '../../lib/session';
import { chooseOrg, createOrg } from './actions';
import { runtimeBrand } from '../../lib/brand';

export const metadata: Metadata = { title: 'Your business' };

type Search = Promise<Record<string, string | undefined>>;

type User = NonNullable<Awaited<ReturnType<typeof currentUser>>>;

function Businesses({ orgs, next }: { orgs: User['sellerOrgs']; next: string }) {
  return (
    <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
      {orgs.map((org) => (
        <li key={org.id}>
          <form
            action={chooseOrg}
            className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <input type="hidden" name="orgId" value={org.id} />
            <input type="hidden" name="next" value={next} />
            <div className="min-w-0">
              <p className="font-semibold [overflow-wrap:anywhere] text-ink">{org.displayName}</p>
              <p className="text-sm text-ink-muted">You are its {org.role}</p>
            </div>
            <button type="submit" className={cn(hubCta('outline'), 'shrink-0')}>
              Work as {org.displayName}
            </button>
          </form>
        </li>
      ))}
    </ul>
  );
}

function NewBusiness({ many, invited }: { many: boolean; invited: boolean }) {
  return (
    <Disclosure
      summary={many ? 'Add another business' : invited ? 'Or set up your own' : 'Your business'}
      open={!many && !invited}
    >
      <form action={createOrg} className="flex flex-col gap-4">
        <label className={FIELD}>
          <span>Business name</span>
          <input
            name="displayName"
            required
            minLength={2}
            maxLength={120}
            className={HUB_CONTROL}
          />
          <small className={HINT}>As your buyers know it, e.g. Kaveri Building Supplies.</small>
        </label>
        <button type="submit" className={cn(hubCta('brand', 'lg'), 'w-full')}>
          Set up the business
        </button>
      </form>
    </Disclosure>
  );
}

export default async function SetupPage({ searchParams }: { searchParams: Search }) {
  const brand = await runtimeBrand();
  const params = await searchParams;
  const user = await currentUser();
  if (!user) redirect('/sign-in?next=/setup');
  const next = safeNext(params.next);
  const many = user.sellerOrgs.length > 0;
  const invitations = await sellerInvitationsOf(user.token);
  return (
    <main id="main" data-ds className={GATE}>
      <section className={GATE_PANEL} aria-labelledby="setup-title">
        <GateMark name={brand.names.seller} />
        <h1 id="setup-title" className={GATE_TITLE}>
          {many
            ? 'Which business?'
            : invitations.length > 0
              ? 'Join a business'
              : 'Set up your business'}
        </h1>
        <Done text={noticeText(params.notice)} />
        <NotDone text={errorText(params.error)} />
        <InvitationList invitations={invitations} back="/setup" />
        {many ? (
          <Businesses orgs={user.sellerOrgs} next={next} />
        ) : invitations.length > 0 ? null : (
          <Muted>
            Tell us your business name. Then add your GST details, where you ship from and what you
            sell; we review and open your payout account.
          </Muted>
        )}
        <NewBusiness many={many} invited={invitations.length > 0} />
        <SignOut className="flex" buttonClassName={hubCta('ghost')} />
      </section>
    </main>
  );
}
