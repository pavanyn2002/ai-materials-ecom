// One rate agreement with a business you supply (rate-agreements.md A3, A4, §6; TD-27): every
// version's terms (prices per unit before GST, minimums, the units and value agreed, validity,
// payment terms), what its orders used, the version waiting for you with the owner's buttons to
// confirm or reject it, and ending it. Only your own agreements are found. In the app's look.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  Alert,
  CELL_SUB,
  HubHead,
  ListCard,
  Page,
  StateBadge,
  hubCta,
} from '../../../../components/ds';
import { AlertIcon, CheckIcon } from '../../../../components/icons';
import { day } from '../../../../lib/format';
import {
  errorOf,
  noticeOf,
  rupeesText,
  STANDING,
  VERSION_STATE,
} from '../../../../lib/rate-agreements';
import { coreApi, requireSeller } from '../../../../lib/session';
import { decideAgreement, endAgreement } from '../../buyers/actions';

export const metadata: Metadata = { title: 'Rate agreement' };

const AGREEMENT_ID = /^rag_[0-9A-HJKMNP-TV-Z]{26}$/;
type Params = Promise<{ id: string }>;
type Search = Promise<{ notice?: string; error?: string }>;

export default async function AgreementPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!AGREEMENT_ID.test(id)) notFound();
  const seller = await requireSeller(`/agreements/${id}`);
  const { data: agreement } = await coreApi(seller.token).GET(
    '/v1/orgs/{orgId}/supplier-agreements/{agreementId}',
    { params: { path: { orgId: seller.org.id, agreementId: id } } },
  );
  if (!agreement) notFound();
  const told = noticeOf(search.notice);
  const problem = errorOf(search.error);
  const used = new Map(agreement.lines.map((l) => [l.lineNo, l.usedQuantity]));
  const versions = [...agreement.versions].reverse();
  return (
    <Page>
      <HubHead title={agreement.name} lede={`With ${agreement.partyName ?? 'a business'}.`} />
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
      <StateBadge tone={STANDING[agreement.standing].tone}>
        {STANDING[agreement.standing].label}
      </StateBadge>
      {versions.map((v) => (
        <ListCard key={v.version} id={`v${v.version}`} title={`Version ${v.version}`}>
          <div className="flex flex-col gap-2 p-5 text-sm text-ink">
            <span className={CELL_SUB}>
              {VERSION_STATE[v.status]} · from {day(v.terms.validFrom)} until{' '}
              {day(v.terms.validUntil)}
            </span>
            <ul className="flex flex-col gap-1">
              {v.terms.lines.map((line) => (
                <li key={line.lineNo}>
                  {line.kind === 'offer'
                    ? `Line ${line.lineNo}: ${rupeesText(line.unitPricePaise)} per unit before GST, at least ${line.minQuantity} an order${line.maxQuantity === null ? '' : `, ${line.maxQuantity} in all`}`
                    : `Line ${line.lineNo}: ${line.discountBps / 100}% off your price, at least ${line.minQuantity} an order`}
                  {v.version === agreement.inForce?.version
                    ? ` (used ${used.get(line.lineNo) ?? 0})`
                    : ''}
                </li>
              ))}
            </ul>
            {v.terms.valueCeilingPaise ? (
              <span>Value agreed in all: {rupeesText(v.terms.valueCeilingPaise)}</span>
            ) : null}
            {v.terms.minOrderPaise ? (
              <span>Least an order comes to: {rupeesText(v.terms.minOrderPaise)}</span>
            ) : null}
            {v.terms.paymentTerms ? <span>Payment terms: {v.terms.paymentTerms}</span> : null}
            <span className={CELL_SUB}>
              Freight is quoted with each order; GST is the product’s rate then.
            </span>
            {v.status === 'proposed' && seller.isOwner && agreement.status !== 'ended' ? (
              <span className="flex flex-wrap gap-3">
                {(['confirm', 'reject'] as const).map((decision) => (
                  <form key={decision} action={decideAgreement}>
                    <input type="hidden" name="agreementId" value={agreement.id} />
                    <input type="hidden" name="version" value={v.version} />
                    <input type="hidden" name="decision" value={decision} />
                    <button
                      type="submit"
                      className={hubCta(decision === 'confirm' ? 'brand' : 'outline', 'sm')}
                    >
                      {decision === 'confirm' ? 'Confirm these rates' : 'Reject'}
                    </button>
                  </form>
                ))}
              </span>
            ) : null}
          </div>
        </ListCard>
      ))}
      {seller.isOwner && agreement.status !== 'ended' ? (
        <form action={endAgreement}>
          <input type="hidden" name="agreementId" value={agreement.id} />
          <button type="submit" className={hubCta('outline')}>
            End this agreement
          </button>
        </form>
      ) : null}
    </Page>
  );
}
