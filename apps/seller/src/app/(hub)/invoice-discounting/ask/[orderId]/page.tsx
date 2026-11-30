// Asking the lender for an advance on one invoice (docs/design/lender-financing.md §4, L1, L2;
// TX-05 screens): what the lender is sent, field by field, the consent's full text, how long it
// stands and that it may be revoked at any time, and a box the owner ticks themself. Nothing goes to
// the lender before that consent is recorded. Owners only; an invoice that may not be offered says
// why instead.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  Alert,
  Bullets,
  CHECK,
  CHECK_BOX,
  Facts,
  FORM,
  HINT,
  HubHead,
  ListCard,
  Page,
  hubCta,
} from '../../../../../components/ds';
import { AlertIcon } from '../../../../../components/icons';
import { day, rupees } from '../../../../../lib/format';
import {
  errorOf,
  FIELD_TEXT,
  HOME,
  ORDER_ID,
  PROBLEM_TEXT,
  askHref,
} from '../../../../../lib/invoice-discounting';
import { coreApi, requireSeller } from '../../../../../lib/session';
import { askForAdvance } from '../../actions';

export const metadata: Metadata = { title: 'Ask for an advance' };

type Params = Promise<{ orderId: string }>;
type Search = Promise<{ error?: string }>;

export default async function AskPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ orderId }, search] = await Promise.all([params, searchParams]);
  if (!ORDER_ID.test(orderId)) notFound();
  const seller = await requireSeller(askHref(orderId));
  const read = await coreApi(seller.token).GET('/v1/orgs/{orgId}/invoice-discounting', {
    params: { path: { orgId: seller.org.id } },
  });
  if (read.response.status === 403) notFound();
  const invoice = read.data?.invoices.find((i) => i.orderId === orderId);
  if (!read.data || !invoice) notFound();
  const { offered, lender, consent } = read.data;
  const lenderName = lender ?? 'the lender';
  const problem = errorOf(search.error);
  const back = { href: HOME, label: 'Invoice discounting' };
  const facts = [
    { key: 'invoice', label: 'Invoice', value: invoice.invoiceNumber ?? 'Not issued' },
    { key: 'amount', label: 'Amount with GST', value: rupees(invoice.amountPaise) },
    {
      key: 'release',
      label: 'Payment due to you',
      value: invoice.releaseAt ? day(invoice.releaseAt) : 'Not set yet',
    },
    { key: 'lender', label: 'Lender', value: lenderName },
  ];
  const blocked = !offered
    ? 'Invoice discounting is not on offer for your business yet.'
    : !invoice.eligible
      ? `This invoice may not be offered now: ${invoice.problems.map((p) => PROBLEM_TEXT[p].toLowerCase()).join('; ')}.`
      : !seller.isOwner
        ? 'Only an owner of your business may ask for an advance and give this consent.'
        : null;
  return (
    <Page>
      <HubHead
        back={back}
        title={`Ask ${lenderName} for an advance`}
        lede="The lender decides whether to advance money against this invoice, how much and at what cost. If it offers, you read its key fact statement and decide; nothing is owed until you accept and it pays."
      />
      {problem ? (
        <Alert tone="danger" icon={<AlertIcon />}>
          {problem}
        </Alert>
      ) : null}
      <ListCard id="invoice" title="The invoice">
        <div className="p-5">
          <Facts items={facts} />
        </div>
      </ListCard>
      <ListCard id="consent" title="Your consent">
        <div className={`${FORM} p-5`} data-slot="discount-consent">
          <p className="text-sm text-ink">{lenderName} is sent only this:</p>
          <Bullets items={consent.fields.map((f) => FIELD_TEXT[f])} />
          <p className={HINT}>
            Never your buyer’s name, GSTIN, address or phone, nor the order’s lines.
          </p>
          <blockquote className="border-l-2 border-border pl-4 text-sm text-ink">
            {consent.text}
          </blockquote>
          <p className={HINT}>
            The consent stands for {consent.days} days for this invoice only, unless you revoke it
            sooner. You may revoke it at any time on the request’s page: nothing more is sent, and a
            request the lender has not paid is withdrawn. Consent version {consent.version}.
          </p>
          {blocked ? (
            <Alert tone="info" icon={<AlertIcon />}>
              {blocked}
            </Alert>
          ) : (
            <form action={askForAdvance} className={FORM}>
              <input type="hidden" name="orderId" value={orderId} />
              <input type="hidden" name="consentVersion" value={consent.version} />
              <label className={CHECK}>
                <input type="checkbox" name="consent" value="yes" required className={CHECK_BOX} />
                <span>I consent, as written above, for my business.</span>
              </label>
              <button type="submit" className={`${hubCta('brand')} self-start`}>
                Send to {lenderName}
              </button>
            </form>
          )}
        </div>
      </ListCard>
    </Page>
  );
}
