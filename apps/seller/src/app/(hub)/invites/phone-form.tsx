'use client';
// Inviting buyers by phone (supplier-invites.md §3, Q1): numbers one per line, a name after a
// comma. The answer shows in place, each invite with its message ready on WhatsApp or SMS from the
// seller's own phone. The full numbers live only in this answer; reloading leaves the last four.
// In the app's look (TF-UI-40): native fields at the hub's 40 px and @brand/site-ui's Alert. Sits
// inside a `data-ds` root (the page's panel).
import { useActionState } from 'react';
import {
  Alert,
  CELL_MAIN,
  CELL_SUB,
  FIELD,
  FORM,
  HINT,
  HUB_CONTROL,
  cn,
  hubCta,
} from '../../../components/ds';
import { AlertIcon, CheckIcon } from '../../../components/icons';
import {
  badLinesText,
  inviteLink,
  inviteMessage,
  MAX_PHONES,
  NOT_INVITED,
  smsUrl,
  whatsappUrl,
} from '../../../lib/invites';
import { errorText } from '../../../lib/messages';
import { invitePhones } from './actions';

interface Props {
  orgId: string;
  webUrl: string;
  seller: string;
  brand: string;
}

export function PhoneInvites({ orgId, webUrl, seller, brand }: Props) {
  const [state, action, pending] = useActionState(invitePhones, NOT_INVITED);
  return (
    <>
      <form action={action} className={FORM}>
        <input type="hidden" name="orgId" value={orgId} />
        <label className={FIELD}>
          <span>Mobile numbers, one per line</span>
          <textarea
            name="phones"
            rows={6}
            required
            placeholder={'98450 12345, Ravi Interiors\n+91 99000 54321'}
            aria-describedby="phones-hint"
            className={HUB_CONTROL}
          />
          <small id="phones-hint" className={HINT}>
            Up to {MAX_PHONES} at a time. Add a name after a comma to greet them by it.
          </small>
        </label>
        {state.error ? (
          <Alert tone="danger" icon={<AlertIcon />}>
            <strong>Not invited.</strong>{' '}
            {state.error === 'phones_invalid' ? badLinesText(state.lines) : errorText(state.error)}
          </Alert>
        ) : null}
        <div>
          <button
            type="submit"
            className={hubCta('brand')}
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? 'Making invites…' : 'Make their invites'}
          </button>
        </div>
      </form>
      {state.invites.length > 0 ? (
        <section aria-labelledby="sent-invites" className="flex min-w-0 flex-col gap-3">
          <Alert tone="success" icon={<CheckIcon />}>
            <strong>Ready to send.</strong> Send each one from your phone now: the full numbers are
            not shown again.
          </Alert>
          <h3 id="sent-invites" className="sr-only">
            Invites to send
          </h3>
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
            {state.invites.map((invite) => {
              const text = inviteMessage({
                seller,
                brand,
                link: inviteLink(webUrl, invite.code),
                name: invite.label,
              });
              const who = invite.label ?? invite.phone;
              return (
                <li
                  key={invite.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <span className="min-w-0">
                    <span className={CELL_MAIN}>{invite.label ?? 'No name'}</span>
                    <span className={cn(CELL_SUB, 'font-mono')}>{invite.phone}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <a
                      className={hubCta('brand', 'sm')}
                      href={whatsappUrl(invite.phone, text)}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Send on WhatsApp to ${who}`}
                    >
                      Send on WhatsApp
                    </a>
                    <a
                      className={hubCta('outline', 'sm')}
                      href={smsUrl(invite.phone, text)}
                      aria-label={`Send by SMS to ${who}`}
                    >
                      SMS
                    </a>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </>
  );
}
