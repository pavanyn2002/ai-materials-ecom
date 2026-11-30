// Invitations to join a household's or a trade buyer's business (pro-team.md §4, R2-30): each one
// by the business's name, the role offered and the day it lapses, with accepting and declining.
// Nothing shows when there are none, nor when Identity cannot list them: the page goes on.
import {
  acceptInvitation,
  declineInvitation,
} from '../../app/account/(signed-in)/invitation-actions';
import { accountInvitations } from '../../i18n/messages/account-invitations';
import { getT } from '../../i18n/server';
import { day } from '../../lib/account/format';
import { siteInvitations, type InvitationPage } from '../../lib/account/invitations';
import { identity } from '../../lib/account/session';
import { cta } from '../ds/styles';
import { Panel } from './ds';

const ROLE_KEY = { owner: 'roleOwner', member: 'roleMember' } as const;

export async function Invitations({ token, back }: { token: string; back: InvitationPage }) {
  const listed = await identity(token)
    .GET('/v1/me/invitations')
    .catch(() => null);
  const invitations = siteInvitations(listed?.data?.invitations ?? []);
  if (invitations.length === 0) return null;
  const t = await getT(accountInvitations);
  return (
    <Panel id="invitations" tone="raised" title={t('title')} lede={t('lede')}>
      <ul className="flex flex-col divide-y divide-border">
        {invitations.map((invitation) => {
          const roleKey = ROLE_KEY[invitation.role as keyof typeof ROLE_KEY];
          return (
            <li key={invitation.id}>
              <section
                aria-label={invitation.orgName}
                data-slot="invitation"
                className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="font-semibold break-words text-ink">{invitation.orgName}</p>
                  <p className="text-sm text-ink-muted">
                    {t('meta', {
                      role: roleKey ? t(roleKey) : invitation.role,
                      date: day(invitation.expiresAt),
                    })}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <form action={acceptInvitation}>
                    <input type="hidden" name="membershipId" value={invitation.id} />
                    <input type="hidden" name="back" value={back} />
                    <button type="submit" className={cta('brand', 'sm')}>
                      {t('accept')}
                    </button>
                  </form>
                  <form action={declineInvitation}>
                    <input type="hidden" name="membershipId" value={invitation.id} />
                    <input type="hidden" name="back" value={back} />
                    <button type="submit" className={cta('outline', 'sm')}>
                      {t('decline')}
                    </button>
                  </form>
                </div>
              </section>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
