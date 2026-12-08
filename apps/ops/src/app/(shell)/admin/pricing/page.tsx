// Fees and commission (pricing.md §2, §5): commission and platform fees, GST rates, levies, trade
// tiers and tiers by volume, each a list of versions effective from a date, and a preview of what a
// service would cost. In the admin's list-and-modal look (TF-UI-31): the charges, service
// charge, commission and GST masters, each list in a list card, adding a version in a
// dialog the URL opens; the preview stays a form on the page. Trade tiers are the store's
// (`pricing.tradePricing`) and rate cards Projects' (`pricing.rateCards`): a single edition
// neither reads nor names the other product's (editions.md §4.4).
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { Alert, HINT, ListCard, OpsHead, Page, TEXT_LINK } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Card, EmptyState } from '../../../../components/kit';
import { DialogLink, RouteDialog } from '../../../../components/route-dialog';
import { dialogHref, openDialog } from '../../../../lib/dialog';
import { errorCode, errorText } from '../../../../lib/messages';
import { GST_RATES_KEY, parsePreview } from '../../../../lib/pricing';
import {
  can,
  coreApi,
  edition,
  publicSettings,
  requireStaff,
  settingInForce,
} from '../../../../lib/server';
import { peopleNames } from '../../../../lib/staff-names';
import { wholeValue, wholeValues } from '../../../../lib/settings';
import { soonestDay } from '../../../../lib/levy-rates';
import { LeviesTable, LevyRateForm, LevyRatesTable } from './levies';
import { PreviewForm, PreviewOutcome, type PreviewFields } from './preview';
import {
  RuleForm,
  RulesTable,
  TaxRateForm,
  TaxRatesTable,
  TradeTierForm,
  TradeTiersTable,
  VolumeRuleForm,
  VolumeRulesTable,
} from './sections';

export const metadata: Metadata = { title: 'Fees and commission' };

type Query = Awaited<SearchParams>;

const PATH = '/admin/pricing';
/** FS-04: the dialog that adds a levy's rate. */
const ADD_LEVY_RATE = 'add-levy-rate';
/** What each "Add" dialog says: versions are appended, never edited. */
const VERSIONS =
  'Versions are never edited: a new one takes over from its date, and earlier ones stay on record.';

/** Public settings (R2-73) the copy states: core-api's pricing/settings.ts keys. */
const FEE_GST = 'tax.gst.fees_rate_bps';
const TDS_SECTION = 'tax.tds.ecommerce.section_label';
const TDS_CEILING = 'tax.tds.ecommerce.exemption_ceiling_paise';

function previewFields(query: Query): PreviewFields {
  const asked = one(query.preview) === '1';
  return {
    scopes: one(query.scopes) ?? 'default',
    sacCode: one(query.sacCode) ?? '',
    lines: one(query.lines) ?? '',
    classification: one(query.classification) ?? 'registered',
    // An unticked box is absent from a GET form, so the defaults hold only before a preview.
    interstate: asked ? one(query.interstate) === 'on' : false,
    hasPan: asked ? one(query.hasPan) === 'on' : true,
    individualOrHuf: asked ? one(query.individualOrHuf) === 'on' : false,
    grossThisYear: one(query.grossThisYear) ?? '',
  };
}

/** One list of versions and the dialog that adds one: the list card's words and the dialog's. */
interface VersionSection {
  id: string;
  title: string;
  lede: string;
  table: ReactNode;
  empty: string;
  count: number;
  /** The "Add" dialog: its key in the URL, its trigger's words, its title and its form. */
  add: { key: string; label: string; title: string; form: ReactNode };
}

/** A list of versions in a list card, its "Add" link beside the title for those who manage. */
function VersionList({
  section,
  canManage,
  addHref,
}: {
  section: VersionSection;
  canManage: boolean;
  addHref: string;
}) {
  return (
    <ListCard
      id={section.id}
      title={section.title}
      lede={section.lede}
      action={
        canManage ? (
          <DialogLink href={addHref} dialog={section.add.key} size="sm">
            {section.add.label}
          </DialogLink>
        ) : null
      }
    >
      {section.count === 0 ? <EmptyState title="None yet" body={section.empty} /> : section.table}
    </ListCard>
  );
}

export default async function PricingPage({ searchParams }: { searchParams: SearchParams }) {
  const [staff, { parts }] = await Promise.all([requireStaff(), edition()]);
  if (!can(staff, 'pricing:read')) notFound();
  const hasTradeTiers = parts['pricing.tradePricing'];
  const hasRateCards = parts['pricing.rateCards'];
  const query = await searchParams;
  const api = coreApi(staff.token);
  const fields = previewFields(query);
  const asked = one(query.preview) === '1' ? parsePreview(fields) : null;
  const canManage = can(staff, 'pricing:manage');
  const [rules, taxRates, levies, tiers, volumeRules, preview, values, gstRates] =
    await Promise.all([
      api.GET('/admin/pricing/rules'),
      api.GET('/admin/pricing/tax-rates'),
      // R3-15: the levies in force and their rates per HSN or SAC (adaptability.md §4.2).
      api.GET('/admin/pricing/levies'),
      hasTradeTiers ? api.GET('/admin/pricing/trade-tiers') : null,
      hasTradeTiers ? api.GET('/admin/pricing/trade-volume-rules') : null,
      asked?.ok ? api.POST('/admin/pricing/preview', { body: asked.body }) : null,
      publicSettings(),
      // The rates list is not public; config:read holders (every pricing:manage holder) read it.
      canManage && can(staff, 'config:read') ? settingInForce(staff.token, GST_RATES_KEY) : null,
    ]);
  // Who added each volume rule, by name where the viewer may read names (FI-15); it never rejects.
  const names = await peopleNames(
    staff,
    (volumeRules?.data?.rules ?? []).map((r) => r.createdBy),
  );
  const loadError =
    rules.error ?? taxRates.error ?? levies.error ?? tiers?.error ?? volumeRules?.error;
  const tds = {
    section: typeof values[TDS_SECTION] === 'string' ? values[TDS_SECTION] : null,
    ceilingPaise: wholeValue(values[TDS_CEILING]),
  };
  const now = new Date();
  const previewError = asked
    ? !asked.ok
      ? errorText('form')
      : preview?.error
        ? errorText(errorCode(preview.error))
        : undefined
    : undefined;
  // FS-04: Finance (config:tax:manage) adds levy rates; the other versions are pricing:manage's.
  const canAddLevyRate = can(staff, 'config:tax:manage');
  const open = canManage || canAddLevyRate ? openDialog(query) : undefined;
  const closeHref = dialogHref(PATH, query);

  const ruleList: VersionSection = {
    id: 'rules',
    title: 'Commission and platform fee',
    lede: 'The most specific scope wins: party, then service or category, then default.',
    table: <RulesTable rules={rules.data?.rules ?? []} now={now} />,
    empty: 'No commission or fee rules. A release cannot be priced without a default commission.',
    count: rules.data?.rules.length ?? 0,
    add: {
      key: 'add-rule',
      label: 'Add a commission or fee',
      title: 'New commission or platform fee version',
      form: <RuleForm feeGstBps={wholeValue(values[FEE_GST])} closeHref={closeHref} />,
    },
  };
  const taxRateList: VersionSection = {
    id: 'tax-rates',
    title: 'GST rates by HSN or SAC',
    lede: 'Goods and services are priced with the rate in force for their code.',
    table: <TaxRatesTable rates={taxRates.data?.taxRates ?? []} now={now} />,
    empty: 'No GST rates. Catalogue cannot publish a product without one.',
    count: taxRates.data?.taxRates.length ?? 0,
    add: {
      key: 'add-tax-rate',
      label: 'Add a GST rate',
      title: 'New GST rate version',
      form: <TaxRateForm rates={wholeValues(gstRates)} closeHref={closeHref} />,
    },
  };
  const tierList: VersionSection = {
    id: 'trade-tiers',
    title: 'Trade tiers',
    lede: 'The seller-funded discount for trade buyers, per tier and category.',
    table: <TradeTiersTable tiers={tiers?.data?.tradeTiers ?? []} now={now} />,
    empty: 'No trade-tier discounts.',
    count: tiers?.data?.tradeTiers.length ?? 0,
    add: {
      key: 'add-trade-tier',
      label: 'Add a tier discount',
      title: 'New trade-tier discount version',
      form: <TradeTierForm closeHref={closeHref} />,
    },
  };
  const volumeList: VersionSection = {
    id: 'volume-rules',
    title: 'Trade tiers by volume',
    lede: 'Each day a verified trade business whose 90-day spend meets a rule moves up to its tier, if that tier’s default discount is larger. Tiers are never lowered by a rule.',
    table: <VolumeRulesTable rules={volumeRules?.data?.rules ?? []} now={now} names={names} />,
    empty: 'No volume rules. Businesses keep the tier Ops give them.',
    count: volumeRules?.data?.rules.length ?? 0,
    add: {
      key: 'add-volume-rule',
      label: 'Add a volume rule',
      title: 'New trade tier by volume',
      form: (
        <VolumeRuleForm
          tiers={[...new Set((tiers?.data?.tradeTiers ?? []).map((t) => t.tier))].sort()}
          closeHref={closeHref}
        />
      ),
    },
  };
  const adding = canManage
    ? [ruleList, taxRateList, ...(hasTradeTiers ? [tierList, volumeList] : [])].find(
        (s) => open === s.add.key,
      )?.add
    : undefined;
  const list = (section: VersionSection) => (
    <VersionList
      section={section}
      canManage={canManage}
      addHref={dialogHref(PATH, query, section.add.key)}
    />
  );

  return (
    <Page>
      <OpsHead
        title="Fees and commission"
        lede={
          <>
            {hasTradeTiers ? (
              <>
                Commission, platform fees, GST rates, trade tiers and{' '}
                <Link href="/admin/pricing#volume-rules" className={TEXT_LINK}>
                  trade tiers by volume
                </Link>
              </>
            ) : (
              'Commission, platform fees and GST rates'
            )}
            , each effective from a date. A quote, order or release keeps the pricing it was made
            with.
            {hasRateCards ? (
              <>
                {' '}
                Platform rates per work item are on{' '}
                <Link href="/admin/rate-cards" className={TEXT_LINK}>
                  rate cards
                </Link>
                .
              </>
            ) : null}
          </>
        }
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? (loadError ? errorCode(loadError) : undefined)}
      />
      {list(ruleList)}
      {list(taxRateList)}
      <ListCard
        id="levies"
        title="Levies on supplies"
        lede="GST, and any cess or levy Finance has put in force from a date with a second person (Settings › Tax and invoices › Levies). Until invoices carry levies, a cart, quote or package priced with one shows it and cannot be ordered, sent or booked."
      >
        <LeviesTable levies={levies.data?.levies ?? []} />
      </ListCard>
      <ListCard
        id="levy-rates"
        title="Levy rates by HSN or SAC"
        lede="Each levy besides GST at its rate for a code from a date; a line looks up its full code, then 6, then 4 digits. Finance adds rates."
        action={
          canAddLevyRate ? (
            <DialogLink
              href={dialogHref(PATH, query, ADD_LEVY_RATE)}
              dialog={ADD_LEVY_RATE}
              size="sm"
            >
              Add a levy rate
            </DialogLink>
          ) : null
        }
      >
        {(levies.data?.rates.length ?? 0) === 0 ? (
          <EmptyState
            title="None"
            body="No levy besides GST has a rate, so prices are GST alone."
          />
        ) : (
          <LevyRatesTable rates={levies.data?.rates ?? []} now={now} />
        )}
      </ListCard>
      {hasTradeTiers ? list(tierList) : null}
      {hasTradeTiers ? list(volumeList) : null}
      <div id="preview" className="grid min-w-0 grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <Card
          title="What would this cost"
          description="A service quote and its release, priced with the rules in force now. Nothing is saved."
        >
          <PreviewForm fields={fields} tds={tds} />
        </Card>
        <Card title="What it would cost">
          {previewError ? (
            <Alert tone="danger">
              <strong>Not worked out.</strong> {previewError}
            </Alert>
          ) : preview?.data ? (
            <PreviewOutcome result={preview.data} tds={tds} />
          ) : (
            <p className={HINT}>Fill in the form to see the customer’s total and the payout.</p>
          )}
        </Card>
      </div>
      {open === ADD_LEVY_RATE && canAddLevyRate && (
        <RouteDialog
          dialog={ADD_LEVY_RATE}
          title="New levy rate"
          description={VERSIONS}
          closeHref={closeHref}
        >
          <LevyRateForm
            levies={levies.data?.levies ?? []}
            soonest={soonestDay(now)}
            closeHref={closeHref}
          />
        </RouteDialog>
      )}
      {adding && (
        <RouteDialog
          dialog={adding.key}
          title={adding.title}
          description={VERSIONS}
          closeHref={closeHref}
        >
          {adding.form}
        </RouteDialog>
      )}
    </Page>
  );
}
