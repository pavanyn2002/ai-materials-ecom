// Businesses that buy from you as their own supplier (rate-agreements.md A1, §6; TD-27): join one
// with the code it gave you, see those you joined, and end a link (its agreements end with it;
// orders placed stand). Joining keeps your one account: you are verified and ready to sell as any
// seller. In the app's look.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Alert,
  CELL_SUB,
  EmptyState,
  FIELD,
  FORM,
  HINT,
  HUB_CONTROL,
  HubHead,
  ListCard,
  Page,
  StateBadge,
  TABLE,
  TEXT_LINK,
  TableBox,
  hubCta,
} from '../../../components/ds';
import { AlertIcon, CheckIcon } from '../../../components/icons';
import { day } from '../../../lib/format';
import { errorOf, LINK_STATE, noticeOf } from '../../../lib/rate-agreements';
import { coreApi, requireSeller } from '../../../lib/session';
import { endBuyer, joinBuyer } from './actions';

export const metadata: Metadata = { title: 'Your business buyers' };

type Search = Promise<{ notice?: string; error?: string }>;

export default async function BuyersPage({ searchParams }: { searchParams: Search }) {
  const search = await searchParams;
  const seller = await requireSeller('/buyers');
  const { data } = await coreApi(seller.token).GET('/v1/orgs/{orgId}/buyer-links', {
    params: { path: { orgId: seller.org.id } },
  });
  const buyers = data?.buyers ?? [];
  const told = noticeOf(search.notice);
  const problem = errorOf(search.error);
  return (
    <Page>
      <HubHead
        title="Your business buyers"
        lede="Businesses that already buy from you can bring you onto their purchasing here, with a code they give you. What you agree with each is seen only by you and that business."
      />
      {told ? (
        <Alert tone="success" icon={<CheckIcon />}>
          {told}
        </Alert>
      ) : null}
      {problem ? (
        <Alert tone="danger" icon={<AlertIcon />}>
          {problem}
        </Alert>
      ) : null}
      {seller.isOwner ? (
        <ListCard id="join" title="Join a business">
          <form action={joinBuyer} className={`${FORM} p-5`}>
            <label className={FIELD}>
              <span>The code the business gave you</span>
              <input
                name="code"
                required
                minLength={12}
                maxLength={20}
                autoComplete="off"
                aria-describedby="code-hint"
                className={HUB_CONTROL}
              />
              <small id="code-hint" className={HINT}>
                12 letters and digits. You join with this account; nothing new is made.
              </small>
            </label>
            <button type="submit" className={hubCta('brand')}>
              Join
            </button>
          </form>
        </ListCard>
      ) : null}
      {buyers.length === 0 ? (
        <EmptyState title="No business buyers yet">
          When a business you supply gives you a code, join it here. Its{' '}
          <Link href="/agreements" className={TEXT_LINK}>
            rate agreements
          </Link>{' '}
          then show here too.
        </EmptyState>
      ) : (
        <ListCard id="buyers" title="Businesses you supply">
          <TableBox label="Businesses you supply" className="border-0">
            <table className={TABLE.table}>
              <caption className={TABLE.caption}>Businesses you supply</caption>
              <thead>
                <tr>
                  <th scope="col" className={TABLE.th}>
                    Business
                  </th>
                  <th scope="col" className={TABLE.th}>
                    State
                  </th>
                  <th scope="col" className={TABLE.th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {buyers.map((b) => (
                  <tr key={b.id}>
                    <td className={TABLE.td}>
                      {b.buyerName ?? 'A business'}
                      {b.acceptedAt ? (
                        <span className={CELL_SUB}>Joined {day(b.acceptedAt)}</span>
                      ) : null}
                    </td>
                    <td className={TABLE.td}>
                      <StateBadge tone={LINK_STATE[b.status].tone}>
                        {LINK_STATE[b.status].label}
                      </StateBadge>
                    </td>
                    <td className={TABLE.td}>
                      {seller.isOwner && b.status === 'active' ? (
                        <form action={endBuyer}>
                          <input type="hidden" name="linkId" value={b.id} />
                          <button type="submit" className={hubCta('outline', 'sm')}>
                            End<span className="sr-only">: {b.buyerName ?? 'this business'}</span>
                          </button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableBox>
        </ListCard>
      )}
    </Page>
  );
}
