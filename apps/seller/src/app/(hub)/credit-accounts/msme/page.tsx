// What buyers owe you as a registered MSME (docs/design/msme-payments.md MP6, §6; FG-03): each
// order on your credit placed after you gave your Udyam number, delivered and not yet paid,
// soonest due first, with how far past the day the MSMED Act allows it is, and your rights in plain
// words. You record payments on each account; nothing here moves money. General information, not
// legal advice.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Alert,
  CELL_SUB,
  CODE,
  EmptyState,
  Figures,
  HINT,
  HubHead,
  ListCard,
  Page,
  StateBadge,
  TABLE,
  TEXT_LINK,
  TableBox,
  hubCta,
} from '../../../../components/ds';
import { AlertIcon } from '../../../../components/icons';
import { day, rupees } from '../../../../lib/format';
import { coreApi, requireSeller } from '../../../../lib/session';
import {
  creditAccountHref,
  MSME_DUES_HREF,
  msmeDueLine,
  STANDING,
  type MsmeDue,
} from '../../../../lib/supplier-credit';

export const metadata: Metadata = { title: 'MSME dues' };

const dayOf = (isoDay: string) => day(`${isoDay}T00:00:00+05:30`);

function DuesTable({ dues }: { dues: readonly MsmeDue[] }) {
  return (
    <ListCard id="dues" title="Orders owed to you">
      <TableBox label="MSME dues" className="border-0">
        <table className={TABLE.table} data-slot="msme-dues">
          <caption className={TABLE.caption}>MSME dues</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                Business
              </th>
              <th scope="col" className={`${TABLE.th} ${TABLE.num}`}>
                Owed
              </th>
              <th scope="col" className={TABLE.th}>
                Due
              </th>
              <th scope="col" className={TABLE.th}>
                State
              </th>
              <th scope="col" className={TABLE.th}>
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {dues.map((d) => {
              const name = d.counterpartyName ?? 'A business';
              return (
                <tr key={d.entryId} data-standing={d.standing}>
                  <td className={TABLE.td}>
                    {name}
                    <span className={CELL_SUB}>
                      <Link href={`/seller-orders/${d.orderId}`} className={TEXT_LINK}>
                        <code className={CODE}>{d.orderId}</code>
                      </Link>{' '}
                      · delivered {dayOf(d.deliveredOn)}
                      {' · '}
                      {d.termsDays} days{d.writtenAgreement ? ' in writing' : ''}
                    </span>
                  </td>
                  <td className={`${TABLE.td} ${TABLE.num}`}>{rupees(d.owedPaise)}</td>
                  <td className={TABLE.td}>{dayOf(d.dueOn)}</td>
                  <td className={TABLE.td}>
                    <StateBadge tone={STANDING[d.standing].tone}>
                      {STANDING[d.standing].label}
                    </StateBadge>
                    <span className={CELL_SUB}>{msmeDueLine(d)}</span>
                  </td>
                  <td className={TABLE.td}>
                    <Link href={creditAccountHref(d.accountId)} className={hubCta('outline', 'sm')}>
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

export default async function MsmeDuesPage() {
  const seller = await requireSeller(MSME_DUES_HREF);
  const read = await coreApi(seller.token).GET('/v1/orgs/{orgId}/credit-accounts/msme-dues', {
    params: { path: { orgId: seller.org.id } },
  });
  const head = (
    <HubHead
      title="MSME dues"
      lede="Orders business buyers placed on your credit after you gave your Udyam number, delivered and not yet paid. The law gives them at most the days agreed in writing, never more than 45 days, or 15 days with nothing in writing."
    />
  );
  if (!read.data) {
    return (
      <Page>
        {head}
        <Alert tone="danger" icon={<AlertIcon />}>
          {read.response.status === 403
            ? 'Only members who see your business’s money may read what buyers owe it.'
            : 'MSME dues cannot be read just now. Try again in a moment.'}
        </Alert>
      </Page>
    );
  }
  const { dues } = read.data;
  const late = dues.filter((d) => d.standing === 'overdue');
  const sum = (list: readonly MsmeDue[]) => list.reduce((t, d) => t + BigInt(d.owedPaise), 0n);
  return (
    <Page>
      {head}
      {dues.length === 0 ? (
        <EmptyState title="Nothing owed to you as an MSME">
          Orders on your credit show here once delivered, until the buyer pays.
        </EmptyState>
      ) : (
        <>
          <Figures
            label="What buyers owe you"
            items={[
              { key: 'owed', label: 'Owed to you', value: rupees(sum(dues)) },
              { key: 'late', label: 'Past the day', value: rupees(sum(late)) },
              { key: 'orders', label: 'Orders', value: String(dues.length) },
            ]}
          />
          <DuesTable dues={dues} />
        </>
      )}
      <ListCard id="rights" title="Your rights as an MSME">
        <div className="flex flex-col gap-3 p-5">
          <p className={HINT}>
            A buyer who pays you later than the law allows owes you compound interest at three times
            the RBI bank rate (MSMED Act section 16), and cannot claim the late amount as an expense
            in its income tax until the year it pays you (section 43B(h)).
          </p>
          <p className={HINT}>
            You may take an unpaid amount to the MSME Samadhaan portal. Record each payment you
            receive on the buyer’s account so this list stays right.
          </p>
          <p className={HINT}>This is general information, not legal advice.</p>
        </div>
      </ListCard>
    </Page>
  );
}
