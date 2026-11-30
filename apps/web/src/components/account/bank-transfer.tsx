// A milestone paid by bank transfer (bank-transfers.md §3, ui-direction.md §1 "money in plain
// words"): what is still to send leads, then the account to send it to by NEFT, RTGS or IMPS and
// its UPI QR, then the few rules in plain words. Everything renders on the server; the copy
// buttons are a convenience on top of text that can be selected. A project under bank escrow
// (bank-escrow.md, D25) is paid into its escrow account at the bank: the account and a reference,
// no UPI, and the rules say where the money is held. In the site's look (TF-UI-11): the lists'
// classes sit on the list, so each line stays `<dt>…</dt><dd>…</dd>`.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import { ordersBankTransfer } from '../../i18n/messages/orders-bank-transfer';
import { serverT } from '../../i18n/server';
import { rupees } from '../../lib/account/format';
import type { TransferDetails, TransferView } from '../../lib/account/bank-transfer';
import { qrPath } from '../../lib/account/qr';
import { cta } from '../ds/styles';
import { CopyButton } from './copy-button';
import { Bullets, Notice } from './ds';

// i18n-ignore: class names
const CARD = 'rounded-container border-border bg-surface flex min-w-0 flex-col gap-4 border p-5';
// i18n-ignore: class names
const H2 = 'font-heading text-ink text-lg font-semibold';
/** A key-and-value list whose lines are plain `<div><dt/><dd/></div>`. */
// i18n-ignore: class names
const LIST =
  'flex flex-col gap-3 text-sm [&_dd]:text-ink [&_dd]:flex [&_dd]:flex-wrap [&_dd]:items-center [&_dd]:gap-2 [&_dd]:font-medium [&_dt]:text-ink-muted [&>div]:flex [&>div]:flex-col [&>div]:gap-1';

/** Modules of white around the code, as the QR standard asks, so a camera finds its edges. */
const QUIET_ZONE = 4;

/** The UPI QR, drawn as SVG on the server. Black on white in both themes: scanners expect it. */
export function UpiQr({ payload, label }: { payload: string; label: string }) {
  const { size, d } = qrPath(payload);
  const side = size + QUIET_ZONE * 2;
  return (
    <svg
      className="size-44 rounded-lg bg-white"
      viewBox={`-${QUIET_ZONE} -${QUIET_ZONE} ${side} ${side}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <rect x={-QUIET_ZONE} y={-QUIET_ZONE} width={side} height={side} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

function Detail({ term, value, copy }: { term: string; value: string; copy: string }) {
  return (
    <div>
      <dt>{term}</dt>
      <dd>
        <span data-slot="transfer-value" className="font-mono break-all">
          {value}
        </span>
        <CopyButton text={value} label={copy} />
      </dd>
    </div>
  );
}

function BankDetails({ details }: { details: TransferDetails }) {
  const t = serverT(ordersBankTransfer);
  return (
    <dl className={LIST}>
      {details.bankName ? (
        <div>
          <dt>{t('bank')}</dt>
          <dd>
            <span data-slot="transfer-value">{details.bankName}</span>
          </dd>
        </div>
      ) : null}
      <Detail term={t('beneficiary')} value={details.beneficiaryName} copy={t('copyName')} />
      <Detail term={t('accountNumber')} value={details.accountNumber} copy={t('copyAccount')} />
      <Detail term={t('ifsc')} value={details.ifsc} copy={t('copyIfsc')} />
      {details.reference ? (
        <Detail term={t('reference')} value={details.reference} copy={t('copyReference')} />
      ) : null}
    </dl>
  );
}

/** The rules for a deposit into the project's escrow account (bank-escrow.md EB2, EB3). */
function EscrowRules({ due }: { due: string }) {
  const t = serverT(ordersBankTransfer);
  return (
    <section className={CARD} aria-labelledby="transfer-rules">
      <h2 id="transfer-rules" className={H2}>
        {t('beforeYouSend')}
      </h2>
      <Bullets items={[t('escrowExact', { due }), t('escrowHeld'), t('escrowOneTransfer')]} />
    </section>
  );
}

function Sums({ view }: { view: TransferView }) {
  const t = serverT(ordersBankTransfer);
  return (
    <dl className="grid gap-px overflow-hidden rounded-xl border border-border bg-border text-sm sm:grid-cols-3 [&_dd]:text-base [&_dd]:font-semibold [&_dd]:text-ink [&_dd]:tabular-nums [&_dt]:text-ink-muted [&>div]:flex [&>div]:flex-col [&>div]:gap-1 [&>div]:bg-surface [&>div]:p-3">
      <div>
        <dt>{t('toPay')}</dt>
        <dd>{rupees(view.amountPaise)}</dd>
      </div>
      <div>
        <dt>{t('received')}</dt>
        <dd>{rupees(view.paidPaise)}</dd>
      </div>
      <div data-due="" className="bg-signal-soft!">
        <dt>{t('stillToSend')}</dt>
        <dd>{rupees(view.duePaise)}</dd>
      </div>
    </dl>
  );
}

/** The transfer while it is open: the money, where to send it, and the rules. */
export function TransferPanel({ view }: { view: TransferView }) {
  const t = serverT(ordersBankTransfer);
  const { details } = view;
  const due = rupees(view.duePaise);
  return (
    <div data-ds className="flex min-w-0 flex-col gap-5">
      <section
        className={cn(CARD, 'border-l-4 border-signal shadow-raised')}
        aria-labelledby="transfer-money"
      >
        <h2
          id="transfer-money"
          className="font-heading text-2xl font-bold tracking-tight text-ink [&>span]:tabular-nums"
        >
          {t.rich('send', { due: <span>{due}</span> })}
        </h2>
        <p className="text-sm text-ink">
          {t.rich(view.state === 'part_paid' ? 'closesPartPaid' : 'closes', {
            when: view.closesAtText,
            b: (chunks) => <strong>{chunks}</strong>,
          })}
        </p>
        <Sums view={view} />
      </section>
      <div className="grid min-w-0 gap-5 md:grid-cols-2">
        <section className={CARD} aria-labelledby="transfer-bank">
          <h2 id="transfer-bank" className={H2}>
            {view.escrow ? t('byBankEscrow') : t('byBank')}
          </h2>
          <BankDetails details={details} />
        </section>
        {details.upiQr && details.upiId ? (
          <section className={CARD} aria-labelledby="transfer-upi">
            <h2 id="transfer-upi" className={H2}>
              {t('byUpi')}
            </h2>
            <UpiQr
              payload={details.upiQr}
              label={t('upiLabel', { name: details.beneficiaryName })}
            />
            <dl className={LIST}>
              <Detail term={t('upiId')} value={details.upiId} copy={t('copyUpi')} />
            </dl>
          </section>
        ) : null}
      </div>
      {view.escrow ? (
        <EscrowRules due={due} />
      ) : (
        <section className={CARD} aria-labelledby="transfer-rules">
          <h2 id="transfer-rules" className={H2}>
            {t('beforeYouSend')}
          </h2>
          <Bullets
            items={[
              t('ruleExact', { due }),
              t('ruleOneTransfer'),
              t('ruleOver'),
              t('ruleMatched'),
              t('ruleOnly'),
            ]}
          />
        </section>
      )}
    </div>
  );
}

/** The transfer after it ended: all of it in (being confirmed), or closed short (refunded). */
export function TransferEnded({ view, projectHref }: { view: TransferView; projectHref: string }) {
  const t = serverT(ordersBankTransfer);
  if (view.state === 'paid') {
    return <Notice tone="success">{t('allIn', { amount: rupees(view.amountPaise) })}</Notice>;
  }
  return (
    <div data-ds className="flex flex-col items-start gap-4">
      <Notice tone="warning">{t('closedShort')}</Notice>
      <Link href={projectHref} className={cta('signal', 'md')}>
        {t('payAgain')}
      </Link>
    </div>
  );
}
