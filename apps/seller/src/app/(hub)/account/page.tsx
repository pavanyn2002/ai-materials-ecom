// The signed-in person's own account (identity.md §4.4, §4.6): invitations to seller businesses
// waiting for an answer, and their phone and email, changed after a fresh code on a current
// contact (step-up) and then a code on the new one. Owners and members alike: it is their own.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Badge,
  Done,
  FIELD_ROW,
  FORM,
  Field,
  HUB_CONTROL,
  HubHead,
  Muted,
  NotDone,
  Page,
  Panel,
  CHECK,
  CHECK_BOX,
  TEXT_LINK,
  hubCta,
} from '../../../components/ds';
import { InvitationList } from '../../../components/invitations';
import {
  ACCOUNT_PATH,
  contactStage,
  kindWord,
  stepUpTarget,
  type ContactStage,
} from '../../../lib/account';
import { sellerInvitationsOf } from '../../../lib/api';
import { errorText, noticeText } from '../../../lib/messages';
import { currentUser, requireSeller } from '../../../lib/session';
import { confirmContact, confirmStepUp, removeContact, startContact, startStepUp } from './actions';

export const metadata: Metadata = { title: 'Your account' };

type Search = Promise<Record<string, string | undefined>>;
type Me = NonNullable<Awaited<ReturnType<typeof currentUser>>>['me'];
type Contact = Me['identities'][number];

function CodeForm({
  action,
  challenge,
  label,
  submit,
}: {
  action: (form: FormData) => Promise<void>;
  challenge: string;
  label: string;
  submit: string;
}) {
  return (
    <form action={action} className={FORM}>
      <input type="hidden" name="challengeId" value={challenge} />
      <Field label={label} hint="The 6 digits in the message; it works for a few minutes.">
        <input
          name="code"
          required
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          className={HUB_CONTROL}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={hubCta('brand')}>
          {submit}
        </button>
        <Link href={ACCOUNT_PATH} className={TEXT_LINK}>
          Cancel
        </Link>
      </div>
    </form>
  );
}

function NewContactForm() {
  return (
    <form action={startContact} className={FORM}>
      <div className={FIELD_ROW}>
        <Field label="Phone or email">
          <select name="kind" defaultValue="email" className={HUB_CONTROL}>
            <option value="email">Email address</option>
            <option value="phone">Mobile number</option>
          </select>
        </Field>
        <Field label="New mobile number or email address">
          <input name="value" required minLength={3} maxLength={320} className={HUB_CONTROL} />
        </Field>
      </div>
      <label className={CHECK}>
        <input type="checkbox" name="replace" className={CHECK_BOX} />
        <span>Replace my current one of that kind, instead of adding this beside it</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={hubCta('brand')}>
          Send a code to the new contact
        </button>
        <Link href={ACCOUNT_PATH} className={TEXT_LINK}>
          Cancel
        </Link>
      </div>
    </form>
  );
}

function Contacts({ contacts, at }: { contacts: readonly Contact[]; at: ContactStage }) {
  const verified = contacts.filter((c) => c.verified).length;
  // Removing needs the step-up too, so it is offered once the person has confirmed.
  const removable = at.stage === 'change' && verified > 1;
  return (
    <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
      {contacts.map((c) => (
        <li
          key={c.id}
          className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="font-medium [overflow-wrap:anywhere] text-ink">{c.masked}</span>
            <span className="text-sm text-ink-muted">{kindWord(c.kind)}</span>
            {c.primary ? <Badge tone="info">Main contact</Badge> : null}
            {c.verified ? null : <Badge tone="warning">Not confirmed</Badge>}
          </div>
          {removable && c.verified ? (
            <form action={removeContact} className="shrink-0">
              <input type="hidden" name="identityId" value={c.id} />
              <button
                type="submit"
                aria-label={`Remove ${c.masked}`}
                className={hubCta('outline', 'sm')}
              >
                Remove
              </button>
            </form>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function Stage({ at, target }: { at: ContactStage; target: string }) {
  switch (at.stage) {
    case 'idle':
      return (
        <form action={startStepUp} className="flex flex-col items-start gap-3">
          <Muted>
            To change them, we first send a code to {target} to confirm it is you. You then have ten
            minutes to add or replace a phone or email.
          </Muted>
          <button type="submit" className={hubCta('outline')}>
            Change your phone or email
          </button>
        </form>
      );
    case 'confirm':
      return (
        <>
          <CodeForm
            action={confirmStepUp}
            challenge={at.challenge}
            label={`Code sent to ${target}`}
            submit="Confirm it is me"
          />
          <form action={startStepUp}>
            <button type="submit" className={hubCta('ghost', 'sm')}>
              Send a new code
            </button>
          </form>
        </>
      );
    case 'change':
      return <NewContactForm />;
    case 'verify':
      return (
        <CodeForm
          action={confirmContact}
          challenge={at.challenge}
          label="Code sent to your new contact"
          submit="Confirm the new contact"
        />
      );
  }
}

export default async function AccountPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  await requireSeller(ACCOUNT_PATH);
  const user = await currentUser();
  if (!user) throw new Error('signed out while reading the account');
  const at = contactStage(params);
  const invitations = await sellerInvitationsOf(user.token);
  const contacts = user.me.identities;
  const target = stepUpTarget(contacts)?.masked ?? 'your current contact';
  return (
    <Page narrow>
      <HubHead
        title="Your account"
        lede="Your own sign-in details and invitations, whichever business you work in."
      />
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      <InvitationList invitations={invitations} back={ACCOUNT_PATH} />
      <Panel
        id="contacts"
        title="Your phone and email"
        lede="You sign in with any of these; codes and security alerts go to them."
      >
        <Contacts contacts={contacts} at={at} />
        <Stage at={at} target={target} />
      </Panel>
    </Page>
  );
}
