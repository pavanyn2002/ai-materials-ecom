// The referrals list's parts (growth.md §2, §3, §4): a referral's state with why it was flagged or
// voided, the people, organisations and transactions it names (linked where Ops has a page and the
// staff member may open it), what it gave, and for growth:manage the decisions its state allows:
// approve a qualified one, void one not yet rewarded with a reason. Server components.
// In the admin's look (TF-UI-40): the admin's table, a flagged row washed and ruled, each
// decision a small form in its row.
import Link from 'next/link';
import { CODE, FLAGGED_ROW, HINT, ROW_LINK } from '../../../../components/ds';
import { Badge, Button, Input, TableScroll } from '../../../../components/kit';
import {
  canApprove,
  canVoid,
  flagText,
  KINDS,
  needsReview,
  REASON_MAX,
  REASON_MIN,
  refOf,
  rewardsOf,
  STATUSES,
  type Referral,
  type View,
} from '../../../../lib/growth';
import { moment } from '../../../../lib/orders';
import { approveReferral, voidReferral } from './actions';

/** A list of short lines in a cell. */
// i18n-ignore: class names
const CELL_LIST = 'flex flex-col gap-1';

/** One decision in a row: its field and button one under the other. */
// i18n-ignore: class names
const ROW_FORM = 'flex min-w-56 flex-col items-start gap-2';

/** An id, linked to its Ops page when there is one this staff member may open. */
function RefId({ id, permissions }: { id: string; permissions: readonly string[] }) {
  const ref = refOf(id, permissions);
  const code = <code className={CODE}>{ref.id}</code>;
  return ref.href ? (
    <Link href={ref.href} className={ROW_LINK}>
      {code}
    </Link>
  ) : (
    code
  );
}

/** A party to a referral: the person, and the trade account or vendor where it is one. */
function Party({
  userId,
  orgId,
  permissions,
}: {
  userId: string;
  orgId: string | null;
  permissions: readonly string[];
}) {
  return (
    <ul className={CELL_LIST}>
      <li>
        <span className="text-ink-muted">Person</span>{' '}
        <RefId id={userId} permissions={permissions} />
      </li>
      {orgId && (
        <li>
          <span className="text-ink-muted">Organisation</span>{' '}
          <RefId id={orgId} permissions={permissions} />
        </li>
      )}
    </ul>
  );
}

function Status({ referral: r }: { referral: Referral }) {
  const { label, tone } = STATUSES[r.status];
  return (
    <div className="flex min-w-40 flex-col items-start gap-1.5">
      <span className="flex flex-wrap gap-1.5">
        <Badge tone={tone}>{label}</Badge>{' '}
        {needsReview(r) && <Badge tone="warning">Flagged for Ops</Badge>}
      </span>
      {r.flag && <p className={HINT}>{flagText(r.flag)}</p>}
      {r.voidReason && <p className={HINT}>Voided: {r.voidReason}</p>}
    </div>
  );
}

function Rewards({
  referral,
  permissions,
}: {
  referral: Referral;
  permissions: readonly string[];
}) {
  const rewards = rewardsOf(referral);
  if (rewards.length === 0) return <span className="text-ink-muted">None yet</span>;
  return (
    <ul className={CELL_LIST}>
      {rewards.map((reward) => (
        <li key={reward.label}>
          {reward.label}
          {reward.couponId && (
            <>
              {' '}
              <RefId id={reward.couponId} permissions={permissions} />
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The referral this form decides, and the view to come back to. */
const Hidden = ({ referral, view }: { referral: Referral; view: View }) => (
  <>
    <input type="hidden" name="referralId" value={referral.id} />
    <input type="hidden" name="view" value={view} />
  </>
);

/** §3: approve a qualified referral, which issues its rewards; void one not yet rewarded. */
function Decide({ referral: r, view }: { referral: Referral; view: View }) {
  const approve = canApprove(r.status);
  const voidable = canVoid(r.status);
  if (!approve && !voidable) return <span className="text-ink-muted">Nothing to decide</span>;
  return (
    <div className="flex flex-col gap-4">
      {approve && (
        <form action={approveReferral} className={ROW_FORM}>
          <Hidden referral={r} view={view} />
          <Button type="submit" size="sm" aria-label={`Approve ${r.id}`}>
            Approve
          </Button>
          <p className={HINT}>Issues the rewards now.</p>
        </form>
      )}
      {voidable && (
        <form action={voidReferral} className={ROW_FORM}>
          <Hidden referral={r} view={view} />
          <Input
            label="Why void it"
            name="reason"
            required
            minLength={REASON_MIN}
            maxLength={REASON_MAX}
            autoComplete="off"
          />
          <Button type="submit" variant="danger" size="sm" aria-label={`Void ${r.id}`}>
            Void
          </Button>
        </form>
      )}
    </div>
  );
}

export function ReferralsTable({
  referrals,
  view,
  permissions,
  canManage,
}: {
  referrals: Referral[];
  view: View;
  permissions: readonly string[];
  canManage: boolean;
}) {
  const caption = `Referrals: ${referrals.length}`;
  const headers = [
    'Referral',
    'Referrer',
    'Referred',
    'Qualified by',
    'Status',
    'Rewards',
    ...(canManage ? ['Decide'] : []),
  ];
  return (
    <TableScroll label={caption}>
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {referrals.map((r) => (
            <tr
              key={r.id}
              id={r.id}
              className={FLAGGED_ROW}
              data-flagged={needsReview(r) ? '' : undefined}
            >
              <td>
                <span className="font-semibold">{KINDS[r.kind]}</span>
                <span className={`block ${HINT}`}>{moment(r.createdAt)}</span>
                <span className="block">
                  <code className={CODE}>{r.id}</code>
                </span>
              </td>
              <td>
                <Party
                  userId={r.referrerUserId}
                  orgId={r.referrerOrgId}
                  permissions={permissions}
                />
              </td>
              <td>
                <Party
                  userId={r.referredUserId}
                  orgId={r.referredOrgId}
                  permissions={permissions}
                />
              </td>
              <td>
                {r.qualifiedBy ? (
                  <>
                    {refOf(r.qualifiedBy, permissions).label}{' '}
                    <RefId id={r.qualifiedBy} permissions={permissions} />
                  </>
                ) : (
                  <span className="text-ink-muted">Not yet</span>
                )}
              </td>
              <td>
                <Status referral={r} />
              </td>
              <td>
                <Rewards referral={r} permissions={permissions} />
              </td>
              {canManage && (
                <td>
                  <Decide referral={r} view={view} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
