// The written authority for the platform to issue the seller's tax invoices, and its turnover band
// (docs/design/seller-invoicing.md §5; FG-06), on Business › Invoicing and on Onboarding: where it
// stands, the text, the owner's acceptance or withdrawal, the history, and the band with what it
// means for IRNs. In the hub's look: white panels, the line to act on as an amber alert, the text
// folded in a disclosure once accepted.
import { day } from '../lib/format';
import {
  authorityBlocks,
  authorityLine,
  authorityParagraphs,
  authorityText,
  bandLabel,
  einvoicingText,
  thresholdText,
  TURNOVER_BANDS,
} from '../lib/invoicing';
import type { InvoicingAuthorityView } from '../lib/types';
import { declareBand, acceptAuthority, revokeAuthority } from '../app/(hub)/invoicing/actions';
import {
  Alert,
  CHECK,
  CHECK_BOX,
  Disclosure,
  FIELD,
  FORM,
  Facts,
  HINT,
  HUB_CONTROL,
  Muted,
  Panel,
  hubCta,
} from './ds';

type From = '/invoicing' | '/onboarding';

function AcceptForm({
  view,
  business,
  from,
}: {
  view: InvoicingAuthorityView;
  business: string;
  from: From;
}) {
  return (
    <form action={acceptAuthority} className={FORM}>
      <input type="hidden" name="from" value={from} />
      <input type="hidden" name="version" value={view.terms.version} />
      <input type="hidden" name="textSha256" value={view.terms.textSha256} />
      <label className={CHECK}>
        <input type="checkbox" name="confirm" required className={CHECK_BOX} />
        <span>I have read this authority and accept it for {business}.</span>
      </label>
      <div>
        <button type="submit" className={hubCta('brand')}>
          Accept the authority
        </button>
      </div>
    </form>
  );
}

function RevokeForm({ from }: { from: From }) {
  return (
    <Disclosure summary="Withdraw the authority">
      <form action={revokeAuthority} className={FORM}>
        <input type="hidden" name="from" value={from} />
        <Muted>
          Invoices, credit notes and debit notes already issued stand. From now on we issue no new
          invoice in your name, so orders cannot be dispatched until you accept it again.
        </Muted>
        <label className={FIELD}>
          <span>Why (optional)</span>
          <input name="reason" maxLength={500} className={HUB_CONTROL} />
        </label>
        <label className={CHECK}>
          <input type="checkbox" name="confirm" required className={CHECK_BOX} />
          <span>I withdraw the authority for this business.</span>
        </label>
        <div>
          <button type="submit" className={hubCta('outline')}>
            Withdraw the authority
          </button>
        </div>
      </form>
    </Disclosure>
  );
}

function History({ events }: { events: InvoicingAuthorityView['history'] }) {
  if (events.length === 0) return null;
  return (
    <Disclosure summary={`History (${events.length})`}>
      <ul className="flex flex-col gap-2 text-sm text-ink" data-slot="authority-history">
        {events.map((e) => (
          <li key={e.id}>
            {e.event === 'accepted'
              ? `Accepted version ${e.version ?? ''} on ${day(e.at)}`
              : `Withdrawn on ${day(e.at)}${e.reason ? `: ${e.reason}` : ''}`}
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}

function BandForm({ view, from }: { view: InvoicingAuthorityView; from: From }) {
  return (
    <form action={declareBand} className={FORM}>
      <input type="hidden" name="from" value={from} />
      <label className={FIELD}>
        <span>Highest aggregate turnover in any financial year since 2017-18</span>
        <select
          name="turnoverBand"
          required
          defaultValue={view.einvoicing.band ?? ''}
          className={HUB_CONTROL}
        >
          <option value="" disabled>
            Choose a band
          </option>
          {TURNOVER_BANDS.map((b) => (
            <option key={b.value} value={b.value}>
              {b.label}
            </option>
          ))}
        </select>
        <small className={HINT}>
          All your GST registrations under one PAN together. E-invoicing applies above{' '}
          {thresholdText(view.einvoicing.thresholdPaise)} (CGST Rules r.48(4); our CA confirms the
          figure).
        </small>
      </label>
      <div>
        <button type="submit" className={hubCta('outline')}>
          Save the turnover band
        </button>
      </div>
    </form>
  );
}

export function InvoicingPanels({
  view,
  owner,
  business,
  from,
}: {
  view: InvoicingAuthorityView | null;
  owner: boolean;
  business: string;
  from: From;
}) {
  if (!view) {
    return (
      <Panel id="invoicing-authority" title="Invoicing authority">
        <Muted>Once your business details are saved.</Muted>
      </Panel>
    );
  }
  const line = authorityLine(view);
  const text = authorityText(view);
  return (
    <>
      <Panel
        id="invoicing-authority"
        title="Invoicing authority"
        lede="We issue your tax invoices, credit notes and debit notes to buyers in your name and under your GSTIN. We do that only with your written authority."
        data-testid="invoicing-authority"
        data-status={view.status}
      >
        {authorityBlocks(line) ? (
          <Alert tone="warning" role="note" data-slot="authority-line">
            {text}
          </Alert>
        ) : (
          <Muted role="note" data-slot="authority-line">
            {text}
            {view.latest ? ` Version ${view.latest.version}, ${day(view.latest.acceptedAt)}.` : ''}
          </Muted>
        )}
        <Disclosure summary={`Version ${view.terms.version}`} open={view.status !== 'current'}>
          <Muted>The authority is in its legal wording, in English.</Muted>
          <div lang="en" className="flex flex-col gap-3 text-sm leading-relaxed text-ink">
            {authorityParagraphs(view.terms.text).map((paragraph, i) => (
              <p key={i}>{paragraph}</p>
            ))}
          </div>
        </Disclosure>
        {!owner ? (
          <Muted>Only the business’s owners accept or withdraw it.</Muted>
        ) : view.status === 'current' ? (
          <RevokeForm from={from} />
        ) : (
          <AcceptForm view={view} business={business} from={from} />
        )}
        <History events={view.history} />
      </Panel>
      <Panel id="einvoicing" title="E-invoicing">
        <Facts
          items={[
            { key: 'band', label: 'Turnover band', value: bandLabel(view.einvoicing.band) },
            { key: 'irn', label: 'IRN on your invoices', value: einvoicingText(view.einvoicing) },
          ]}
        />
        {owner ? <BandForm view={view} from={from} /> : null}
      </Panel>
    </>
  );
}
