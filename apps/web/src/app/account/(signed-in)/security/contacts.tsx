// The account's phone and email (identity.md §4.6, R0-05), and the step the change is at: the
// first code on the current contact, then the new contact (or removing one) for ten minutes, then
// the code on the new contact.
import { Badge, cn } from '@brand/site-ui';
import Link from 'next/link';
import { Actions, Panel } from '../../../../components/account/ds';
import {
  CHECK,
  CHECK_BOX,
  CHOICE_INPUT,
  CHOICE_PILL,
  CONTROL,
  cta,
  FIELD,
  FIELDSET,
  LEGEND,
} from '../../../../components/ds/styles';
import { accountContacts } from '../../../../i18n/messages/account-contacts';
import type { TranslatorOf } from '../../../../i18n/catalogue';
import { SECURITY_PATH, type ContactStage } from '../../../../lib/account/contacts';
import {
  addContact,
  confirmContactChange,
  removeContact,
  startContactChange,
  verifyContact,
} from './contact-actions';

export interface Contact {
  id: string;
  kind: 'phone' | 'email';
  masked: string;
  verified: boolean;
  primary: boolean;
}

export type T = TranslatorOf<typeof accountContacts>;

function CodeForm({
  action,
  challenge,
  sentTo,
  button,
  t,
}: {
  action: (form: FormData) => Promise<void>;
  challenge: string;
  sentTo?: string | null;
  button: string;
  t: T;
}) {
  return (
    <form action={action} className="flex flex-col items-start gap-4">
      <input type="hidden" name="challenge" value={challenge} />
      {sentTo ? <input type="hidden" name="sentTo" value={sentTo} /> : null}
      <label className={cn(FIELD, 'w-full max-w-xs')}>
        <span>{t('code')}</span>
        <input
          className={cn(CONTROL, 'font-mono tracking-[0.3em]')}
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
        />
      </label>
      <button type="submit" className={cta('brand', 'md')}>
        {button}
      </button>
    </form>
  );
}

function StartAgain({ t }: { t: T }) {
  return (
    <Actions>
      <form action={startContactChange}>
        <button type="submit" className={cta('outline', 'sm')}>
          {t('newCode')}
        </button>
      </form>
      <Link href={SECURITY_PATH} className={cta('ghost', 'sm')}>
        {t('notNow')}
      </Link>
    </Actions>
  );
}

function ChangeForm({ contacts, t }: { contacts: readonly Contact[]; t: T }) {
  return (
    <>
      <p className="text-sm text-ink-muted">{t('changeLede')}</p>
      <form action={addContact} className="flex flex-col items-start gap-4">
        <fieldset className={FIELDSET}>
          <legend className={LEGEND}>{t('kind')}</legend>
          <div className="flex flex-wrap gap-2">
            {(['email', 'phone'] as const).map((kind, i) => (
              <label key={kind} className={CHOICE_PILL}>
                <input
                  className={CHOICE_INPUT}
                  type="radio"
                  name="kind"
                  value={kind}
                  defaultChecked={i === 0}
                />
                <span>{kind === 'email' ? t('kindEmail') : t('kindPhone')}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className={cn(FIELD, 'w-full max-w-md')}>
          <span>{t('value')}</span>
          <input className={CONTROL} name="value" minLength={3} maxLength={320} required />
        </label>
        <label className={CHECK}>
          <input className={CHECK_BOX} type="checkbox" name="replace" value="yes" />
          <span>{t('replace')}</span>
        </label>
        <button type="submit" className={cta('brand', 'md')}>
          {t('sendCode')}
        </button>
      </form>
      {contacts.length > 1 ? (
        <Actions>
          {contacts.map((c) => (
            <form key={c.id} action={removeContact}>
              <input type="hidden" name="identityId" value={c.id} />
              <button type="submit" className={cta('outline', 'sm')}>
                {t('remove', { contact: c.masked })}
              </button>
            </form>
          ))}
        </Actions>
      ) : null}
    </>
  );
}

function Step({ step, contacts, t }: { step: ContactStage; contacts: readonly Contact[]; t: T }) {
  switch (step.stage) {
    case 'start':
      return (
        <form action={startContactChange}>
          <button type="submit" className={cta('outline', 'md')}>
            {t('start')}
          </button>
        </form>
      );
    case 'confirm':
      return (
        <>
          <p className="text-sm text-ink-muted">
            {step.sentTo ? t('confirmSentTo', { to: step.sentTo }) : t('confirmSent')}
          </p>
          <CodeForm
            action={confirmContactChange}
            challenge={step.challenge}
            sentTo={step.sentTo}
            button={t('confirm')}
            t={t}
          />
          <StartAgain t={t} />
        </>
      );
    case 'change':
      return <ChangeForm contacts={contacts} t={t} />;
    case 'verify':
      return (
        <>
          <p className="text-sm text-ink-muted">{t('verifyLede')}</p>
          <CodeForm action={verifyContact} challenge={step.challenge} button={t('add')} t={t} />
          <Link href={SECURITY_PATH} className={cn(cta('ghost', 'sm'), 'self-start')}>
            {t('notNow')}
          </Link>
        </>
      );
  }
}

/** Synchronous, so the page renders it in one pass: the page reads the language for it. */
export function Contacts({
  contacts,
  step,
  t,
}: {
  contacts: readonly Contact[];
  step: ContactStage;
  t: T;
}) {
  return (
    <Panel id="contacts" title={t('title')} lede={t('lede')}>
      <ul aria-label={t('listLabel')} className="flex flex-col divide-y divide-border">
        {contacts.map((c) => (
          <li
            key={c.id}
            data-slot="contact"
            className="flex flex-wrap items-center justify-between gap-2 py-2"
          >
            <span className="flex min-w-0 flex-col">
              <span className="text-sm text-ink-muted">
                {c.kind === 'email' ? t('kindEmail') : t('kindPhone')}
              </span>
              <span className="font-medium break-words text-ink">{c.masked}</span>
            </span>
            <span className="flex gap-2">
              {c.primary ? <Badge tone="info">{t('primary')}</Badge> : null}
              {c.verified ? null : <Badge tone="warning">{t('unverified')}</Badge>}
            </span>
          </li>
        ))}
      </ul>
      <Step step={step} contacts={contacts} t={t} />
    </Panel>
  );
}
