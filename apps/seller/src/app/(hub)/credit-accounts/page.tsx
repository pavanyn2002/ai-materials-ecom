// Credit you give your business buyers (docs/design/supplier-credit.md §6, D2, D3; TD-17): your own
// switch to offer it, what your buyers owe you in all and overdue, each buyer's account with its
// limit, days, what it owes and has available and whether it accepted the terms, and, for an owner
// while credit is on offer, opening an account for a verified business. You are the creditor: the
// buyer pays you directly and nothing passes through the platform.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Alert,
  CELL_SUB,
  CHECK,
  CHECK_BOX,
  EmptyState,
  Field,
  Figures,
  FIELD_ROW,
  FORM,
  HINT,
  HUB_CONTROL,
  HubHead,
  ListCard,
  Page,
  StateBadge,
  TABLE,
  TableBox,
  hubCta,
} from '../../../components/ds';
import { AlertIcon, CheckIcon } from '../../../components/icons';
import { day, rupees } from '../../../lib/format';
import { coreApi, requireSeller } from '../../../lib/session';
import {
  ACCOUNT_STATE,
  creditAccountHref,
  errorOf,
  MSME_DUES_HREF,
  noticeOf,
  TERMS_MAX,
  TERMS_MIN,
  type CreditAccount,
} from '../../../lib/supplier-credit';
import { openCreditAccount, setCreditOffer } from './actions';

export const metadata: Metadata = { title: 'Credit accounts' };

type Search = Promise<{ notice?: string; error?: string }>;

/** D3: the supplier's own switch, with what it means. */
function OfferSwitch({ offered, isOwner }: { offered: boolean; isOwner: boolean }) {
  return (
    <ListCard id="offer" title="Credit on offer">
      <div className={`${FORM} p-5`}>
        <p className="text-sm text-ink" data-slot="credit-offer" data-offered={offered}>
          {offered
            ? 'On. Businesses you open an account for may buy on your credit at checkout.'
            : 'Off. No business buys on your credit; what is owed stays owed.'}
        </p>
        {isOwner ? (
          <form action={setCreditOffer}>
            <input type="hidden" name="offered" value={offered ? 'no' : 'yes'} />
            <button type="submit" className={hubCta(offered ? 'outline' : 'brand')}>
              {offered ? 'Stop offering credit' : 'Offer credit to my business buyers'}
            </button>
          </form>
        ) : (
          <p className={HINT}>An owner switches this.</p>
        )}
      </div>
    </ListCard>
  );
}

/** D2: an account opened for one of the businesses you supply, or one typed by its ID. */
function OpenAccount({ buyers }: { buyers: readonly { orgId: string; name: string }[] }) {
  return (
    <ListCard id="open" title="Open an account">
      <form action={openCreditAccount} className={`${FORM} p-5`}>
        <div className={FIELD_ROW}>
          {buyers.length > 0 ? (
            <Field label="Business">
              <select name="buyer" className={HUB_CONTROL} defaultValue="">
                <option value="">Choose a business you supply</option>
                {buyers.map((b) => (
                  <option key={b.orgId} value={b.orgId}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <Field
            label={buyers.length > 0 ? 'Or its business ID' : 'Its business ID'}
            hint="The business gives you this (org_…). Credit is opened for a verified business only."
          >
            <input
              name="buyerOrgId"
              className={HUB_CONTROL}
              autoComplete="off"
              maxLength={40}
              pattern="org_[0-9A-HJKMNP-TV-Z]{26}"
            />
          </Field>
        </div>
        <div className={FIELD_ROW}>
          <Field label="Limit (₹)" hint="The most it may owe you at once.">
            <input name="limit" required inputMode="decimal" className={HUB_CONTROL} />
          </Field>
          <Field label="Days to pay" hint="Counted from the day an order is delivered in full.">
            <input
              name="days"
              type="number"
              min={TERMS_MIN}
              max={TERMS_MAX}
              defaultValue={30}
              required
              className={HUB_CONTROL}
            />
          </Field>
        </div>
        <label className={CHECK}>
          <input type="checkbox" name="written" value="yes" className={CHECK_BOX} />
          <span>These days are agreed with the business in writing</span>
        </label>
        <p className={HINT}>
          If you gave your Udyam number, the MSMED Act limits the days you may give: fewer without a
          written agreement. The business accepts the days, and the agreement, before its first
          order.
        </p>
        <button type="submit" className={`${hubCta('brand')} self-start`}>
          Open the account
        </button>
      </form>
    </ListCard>
  );
}

/** Each buyer's account: its state, limit and days, what it owes and has available. */
function AccountsTable({ accounts }: { accounts: readonly CreditAccount[] }) {
  return (
    <ListCard id="accounts" title="Accounts">
      <TableBox label="Credit accounts" className="border-0">
        <table className={TABLE.table} data-slot="credit-accounts">
          <caption className={TABLE.caption}>Credit accounts</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                Business
              </th>
              <th scope="col" className={TABLE.th}>
                State
              </th>
              <th scope="col" className={`${TABLE.th} ${TABLE.num}`}>
                Limit
              </th>
              <th scope="col" className={`${TABLE.th} ${TABLE.num}`}>
                Owed
              </th>
              <th scope="col" className={`${TABLE.th} ${TABLE.num}`}>
                Overdue
              </th>
              <th scope="col" className={TABLE.th}>
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((a) => {
              const state = ACCOUNT_STATE[a.status];
              const name = a.buyerName ?? 'A business';
              return (
                <tr key={a.id}>
                  <td className={TABLE.td}>
                    {name}
                    <span className={CELL_SUB}>
                      {a.termsDays} days{a.writtenAgreement ? ' in writing' : ''} ·{' '}
                      {a.accepted && a.acceptedAt
                        ? `terms accepted ${day(a.acceptedAt)}`
                        : 'terms not yet accepted'}
                    </span>
                  </td>
                  <td className={TABLE.td}>
                    <StateBadge tone={state.tone}>{state.label}</StateBadge>
                    {a.blocked ? <span className={CELL_SUB}>New orders blocked</span> : null}
                  </td>
                  <td className={`${TABLE.td} ${TABLE.num}`}>{rupees(a.limitPaise)}</td>
                  <td className={`${TABLE.td} ${TABLE.num}`}>{rupees(a.exposurePaise)}</td>
                  <td className={`${TABLE.td} ${TABLE.num}`}>{rupees(a.overduePaise)}</td>
                  <td className={TABLE.td}>
                    <Link href={creditAccountHref(a.id)} className={hubCta('outline', 'sm')}>
                      Open<span className="sr-only">: {name}</span>
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
}

export default async function CreditAccountsPage({ searchParams }: { searchParams: Search }) {
  const search = await searchParams;
  const seller = await requireSeller('/credit-accounts');
  const api = coreApi(seller.token);
  const at = { params: { path: { orgId: seller.org.id } } };
  const [read, links] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/credit-accounts', at),
    api.GET('/v1/orgs/{orgId}/buyer-links', at).catch(() => null),
  ]);
  const told = noticeOf(search.notice);
  const problem = errorOf(search.error);
  const head = (
    <HubHead
      title="Credit accounts"
      lede="Let a business you know buy now and pay you within its days, up to a limit you set. It pays you directly; nothing passes through us, and you record each payment here."
    />
  );
  if (!read.data) {
    return (
      <Page>
        {head}
        <Alert tone="danger" icon={<AlertIcon />}>
          {read.response.status === 403
            ? 'Only members who see your business’s money may open credit accounts.'
            : 'Credit accounts cannot be read just now. Try again in a moment.'}
        </Alert>
      </Page>
    );
  }
  const { offered, accounts } = read.data;
  const withAccount = new Set(accounts.map((a) => a.buyerOrgId));
  const buyers = (links?.data?.buyers ?? [])
    .filter((b) => b.status === 'active' && !withAccount.has(b.buyerOrgId))
    .map((b) => ({ orgId: b.buyerOrgId, name: b.buyerName ?? b.buyerOrgId }));
  const sum = (pick: (a: CreditAccount) => string) =>
    accounts.reduce((total, a) => total + BigInt(pick(a)), 0n);
  return (
    <Page>
      {head}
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
      {accounts.length > 0 ? (
        <Figures
          label="What your buyers owe you"
          items={[
            { key: 'owed', label: 'Owed to you', value: rupees(sum((a) => a.exposurePaise)) },
            { key: 'due', label: 'Due now', value: rupees(sum((a) => a.dueNowPaise)) },
            { key: 'overdue', label: 'Overdue', value: rupees(sum((a) => a.overduePaise)) },
            { key: 'accounts', label: 'Accounts', value: String(accounts.length) },
          ]}
        />
      ) : null}
      {accounts.some((a) => a.msmeMaxDays !== null) ? (
        <p className={HINT}>
          You are a registered MSME.{' '}
          <Link href={MSME_DUES_HREF} className="underline">
            See what buyers owe you past the day the law allows
          </Link>
          .
        </p>
      ) : null}
      <OfferSwitch offered={offered} isOwner={seller.isOwner} />
      {offered && seller.isOwner ? <OpenAccount buyers={buyers} /> : null}
      {accounts.length === 0 ? (
        <EmptyState title="No credit accounts yet">
          Offer credit, then open an account for each business you trust with one.
        </EmptyState>
      ) : (
        <AccountsTable accounts={accounts} />
      )}
    </Page>
  );
}
