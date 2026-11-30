// Invitations to seller businesses waiting for the signed-in person's answer (identity.md §4.4,
// pro-team.md R2-30): each business, the role it offers and until when, with accepting and
// declining. Shown where an invitee lands (/setup) and on their account.
import { acceptInvitation, declineInvitation } from '../app/(hub)/account/invitation-actions';
import { roleWords, type Invitation } from '../lib/account';
import { day } from '../lib/format';
import { SUB_TITLE, hubCta } from './ds';

export function InvitationList({
  invitations,
  back,
}: {
  invitations: readonly Invitation[];
  /** The page to come back to after declining. */
  back: string;
}) {
  if (invitations.length === 0) return null;
  return (
    <section aria-labelledby="invitations-title" className="flex flex-col gap-3">
      <h2 id="invitations-title" className={SUB_TITLE}>
        {invitations.length === 1 ? 'You are invited' : 'You are invited to these businesses'}
      </h2>
      <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
        {invitations.map((invitation) => (
          <li
            key={invitation.id}
            className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="font-semibold [overflow-wrap:anywhere] text-ink">
                {invitation.orgName}
              </p>
              <p className="text-sm text-ink-muted">
                Join as {roleWords(invitation.role)} · open until {day(invitation.expiresAt)}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <form action={acceptInvitation}>
                <input type="hidden" name="membershipId" value={invitation.id} />
                <input type="hidden" name="back" value={back} />
                <button
                  type="submit"
                  aria-label={`Accept the invitation to ${invitation.orgName}`}
                  className={hubCta('brand')}
                >
                  Accept
                </button>
              </form>
              <form action={declineInvitation}>
                <input type="hidden" name="membershipId" value={invitation.id} />
                <input type="hidden" name="back" value={back} />
                <button
                  type="submit"
                  aria-label={`Decline the invitation to ${invitation.orgName}`}
                  className={hubCta('outline')}
                >
                  Decline
                </button>
              </form>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
