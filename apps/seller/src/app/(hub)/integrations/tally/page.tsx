// Tally (docs/design/seller-api.md §6): the ledger names of the seller's Tally company, the export
// of a period's vouchers (sales, counter bills and credit notes, deductions, payouts) as one file
// Tally imports, and the stock summary imported back as stock and prices. Owners only; how stock
// last arrived from each connector is everyone's (offers.md §3.1, TD-08b). In the app's look
// (TF-UI-40): each part a titled section with its form in a white surface.
import type { Metadata } from 'next';
import {
  CHECK,
  CHECK_BOX,
  Done,
  FIELD,
  FIELDSET,
  FIELD_ROW,
  FORM,
  HINT,
  HUB_CONTROL,
  HubHead,
  LEGEND,
  NotDone,
  Page,
  SECTION_TITLE,
  Surface,
  hubCta,
} from '../../../../components/ds';
import { locations, stockSyncs } from '../../../../lib/api';
import { EXPORT_PART_LABELS, EXPORT_PARTS, lastMonth } from '../../../../lib/integrations';
import { errorText, noticeText } from '../../../../lib/messages';
import { coreApi, requireSeller } from '../../../../lib/session';
import { IntegrationsNav, OwnersOnly } from '../integrations-nav';
import { StockSyncs } from '../stock-syncs';
import { saveTallySettings } from './actions';
import { ImportForm } from './import-form';

/** A titled part of the page, its heading's id the anchor. */
// i18n-ignore: class names
const SECTION = 'flex min-w-0 flex-col gap-3';

export const metadata: Metadata = { title: 'Tally' };

type Search = Promise<Record<string, string | undefined>>;

const LEDGER_LABELS: Record<string, string> = {
  marketplace: 'The marketplace (sundry debtor)',
  marketplaceSales: 'Marketplace sales',
  counterSales: 'Counter sales',
  outputCgst: 'Output CGST',
  outputSgst: 'Output SGST',
  outputIgst: 'Output IGST',
  cash: 'Cash',
  upi: 'UPI received',
  card: 'Card received',
  counterCredit: 'Counter customers on credit',
  commission: 'Marketplace commission',
  inputGstFees: 'GST on marketplace fees',
  tdsReceivable: 'TDS deducted by the marketplace',
  tcsReceivable: 'TCS collected (GST)',
  bank: 'Your bank',
};

type Places = Awaited<ReturnType<typeof locations>>;

const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

export default async function TallyPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/integrations/tally');
  // The owner's Tally settings and addresses, and everyone's connector runs, read at once.
  const [[settings, places], syncs] = await Promise.all([
    seller.isOwner
      ? Promise.all([
          coreApi(seller.token)
            .GET('/v1/orgs/{orgId}/tally/settings', { params: { path: { orgId: seller.org.id } } })
            .then((r) => r.data ?? null),
          locations(seller).catch(() => []),
        ])
      : Promise.resolve<[null, Places]>([null, []]),
    stockSyncs(seller),
  ]);
  const period = lastMonth(istToday());
  const open = places.filter((p) => p.status === 'active');
  return (
    <Page>
      <HubHead
        title="Tally"
        lede="Take your marketplace and counter sales, our deductions and your payouts into Tally as vouchers, and bring your stock summary back as stock and prices."
      >
        <IntegrationsNav current="/integrations/tally" />
      </HubHead>
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      <StockSyncs syncs={syncs} />
      {!seller.isOwner ? (
        <OwnersOnly />
      ) : !settings ? (
        <NotDone text="Tally is unavailable for a moment; refresh to try again." />
      ) : (
        <>
          <section className={SECTION} aria-labelledby="export">
            <h2 id="export" className={SECTION_TITLE}>
              Export vouchers
            </h2>
            <Surface>
              <form action="/integrations/tally/export.xml" method="get" className={FORM}>
                <div className={FIELD_ROW}>
                  <label className={FIELD}>
                    <span>From</span>
                    <input
                      type="date"
                      name="from"
                      required
                      defaultValue={period.from}
                      className={HUB_CONTROL}
                    />
                  </label>
                  <label className={FIELD}>
                    <span>To</span>
                    <input
                      type="date"
                      name="to"
                      required
                      defaultValue={period.to}
                      className={HUB_CONTROL}
                    />
                  </label>
                </div>
                <fieldset className={FIELDSET}>
                  <legend className={LEGEND}>Include</legend>
                  {EXPORT_PARTS.map((part) => (
                    <label key={part} className={CHECK}>
                      <input
                        type="checkbox"
                        name="include"
                        value={part}
                        defaultChecked
                        className={CHECK_BOX}
                      />
                      <span>{EXPORT_PART_LABELS[part]}</span>
                    </label>
                  ))}
                </fieldset>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="submit" className={hubCta('brand')}>
                    Download the Tally file
                  </button>
                </div>
                <p className={HINT}>
                  Up to 92 days. In Tally: Gateway of Tally → Import → Transactions, and choose the
                  file. Import each period once.
                </p>
              </form>
            </Surface>
          </section>
          <section className={SECTION} aria-labelledby="ledgers">
            <h2 id="ledgers" className={SECTION_TITLE}>
              Your Tally company and ledgers
            </h2>
            <p className={HINT}>
              Every voucher uses these ledger names; your Tally company needs a ledger with each
              name. Change them to your own.
            </p>
            <Surface>
              <form action={saveTallySettings} className={FORM}>
                <label className={FIELD}>
                  <span>Company name in Tally (optional)</span>
                  <input
                    name="companyName"
                    maxLength={100}
                    defaultValue={settings.companyName ?? ''}
                    className={HUB_CONTROL}
                  />
                </label>
                <div className={FIELD_ROW}>
                  {Object.entries(settings.ledgers).map(([key, name]) => (
                    <label key={key} className={FIELD}>
                      <span>{LEDGER_LABELS[key] ?? key}</span>
                      <input
                        name={`ledger.${key}`}
                        required
                        maxLength={100}
                        defaultValue={name}
                        className={HUB_CONTROL}
                      />
                    </label>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="submit" className={hubCta('outline')}>
                    Save ledger names
                  </button>
                </div>
              </form>
            </Surface>
          </section>
          <section className={SECTION} aria-labelledby="import">
            <h2 id="import" className={SECTION_TITLE}>
              Import stock from Tally
            </h2>
            <p className={HINT}>
              In Tally, open Stock Summary and export it (XML or CSV). An item matches an offer when
              its name is the offer’s SKU. Nothing changes until you apply the preview.
            </p>
            {open.length === 0 ? (
              <p className={HINT}>Add a pickup address with offers first.</p>
            ) : (
              <ImportForm
                orgId={seller.org.id}
                locations={open.map((l) => ({ id: l.id, name: l.name, code: l.code }))}
              />
            )}
          </section>
        </>
      )}
    </Page>
  );
}
