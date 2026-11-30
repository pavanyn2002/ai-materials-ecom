// Onboarding (seller-hub.md §3, Q1): the steps, then the form for what is left: business details
// with PAN and GST checked at the source on save, sending them for review, and the payout account
// once verified. Pickup addresses and categories have their own pages. Under the steps, the
// seller's readiness (seller-hub.md §3.1, TD-08b): what is missing with where to fix it, the checks
// so far, the categories and authorisations it may sell under, and where it ships from. In
// the hub's look (TF-UI-40): the head, the steps on a white surface, then one panel per part. The
// written authority to invoice in its name and its turnover band (FG-06) have their panels here too.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Alert,
  Done,
  FIELD,
  FIELDSET,
  FIELD_ROW,
  FORM,
  Facts,
  HINT,
  HUB_CONTROL,
  HubHead,
  LEGEND,
  Muted,
  NotDone,
  Page,
  Panel,
  STEP_FORM,
  Surface,
  TEXT_LINK,
  cn,
  hubCta,
} from '../../../components/ds';
import { FromGst, GstFillNote } from '../../../components/gst-fill-note';
import { Readiness } from '../../../components/readiness';
import { Steps } from '../../../components/steps';
import { InvoicingPanels } from '../../../components/invoicing-panel';
import {
  categories,
  hubSettings,
  invoicingAuthority,
  locations,
  network,
  readiness,
} from '../../../lib/api';
import { day } from '../../../lib/format';
import { fromGst, kept, type GstField, type GstFill } from '../../../lib/gst-fill';
import { gstFillOf } from '../../../lib/gst-lookup';
import { errorText, noticeText } from '../../../lib/messages';
import { nextStep, onboardingSteps } from '../../../lib/onboarding';
import { requireSeller } from '../../../lib/session';
import type { PartyView } from '../../../lib/types';
import { whatsappDraftOf } from '../../../lib/whatsapp';
import { fillFromGst, openPayoutAccount, saveBusiness, submitApplication } from './actions';

export const metadata: Metadata = { title: 'Onboarding' };

type Search = Promise<Record<string, string | undefined>>;

const BUSINESS_TYPES: Record<string, string> = {
  proprietorship: 'Proprietorship',
  partnership: 'Partnership',
  private_limited: 'Private limited company',
  public_limited: 'Public limited company',
  llp: 'LLP',
  trust: 'Trust',
  society: 'Society',
  individual: 'Individual',
};

type WhatsappDraft = NonNullable<Awaited<ReturnType<typeof whatsappDraftOf>>>;
/** A field's first value: the GST records', else what was typed, else what is saved. */
type Initial = (name: string, saved: string) => string;

/** The mark on the PAN when it came from the GSTIN. */
// i18n-ignore: class names
const FROM_GSTIN = 'text-info-fg text-xs font-medium';

/** The registered address, as on the GST registration. */
function AddressFields({
  address,
  fill,
  initial,
}: {
  address: PartyView['registeredAddress'] | undefined;
  fill: GstFill | null;
  initial: Initial;
}) {
  return (
    <fieldset className={FIELDSET}>
      <legend className={LEGEND}>Registered business address</legend>
      <small className={HINT}>
        As on your GST registration; we print it on the invoices we issue for you.
      </small>
      <label className={FIELD}>
        <span>Building and street</span>
        <input
          name="addressLine1"
          required
          maxLength={200}
          defaultValue={initial('addressLine1', address?.line1 ?? '')}
          className={HUB_CONTROL}
        />
        <FromGst shown={fromGst(fill, 'addressLine1')} />
      </label>
      <label className={FIELD}>
        <span>Area (optional)</span>
        <input
          name="addressLine2"
          maxLength={200}
          defaultValue={initial('addressLine2', address?.line2 ?? '')}
          className={HUB_CONTROL}
        />
        <FromGst shown={fromGst(fill, 'addressLine2')} />
      </label>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>City</span>
          <input
            name="addressCity"
            required
            maxLength={100}
            defaultValue={initial('addressCity', address?.city ?? '')}
            className={HUB_CONTROL}
          />
          <FromGst shown={fromGst(fill, 'addressCity')} />
        </label>
        <label className={FIELD}>
          <span>State code</span>
          <input
            name="addressState"
            required
            maxLength={2}
            placeholder="KA"
            autoCapitalize="characters"
            defaultValue={initial('addressState', address?.state ?? '')}
            className={HUB_CONTROL}
          />
          <FromGst shown={fromGst(fill, 'addressState')} />
        </label>
        <label className={FIELD}>
          <span>PIN code</span>
          <input
            name="addressPincode"
            required
            inputMode="numeric"
            maxLength={6}
            defaultValue={initial('addressPincode', address?.pincode ?? '')}
            className={HUB_CONTROL}
          />
          <FromGst shown={fromGst(fill, 'addressPincode')} />
        </label>
      </div>
    </fieldset>
  );
}

/**
 * The seller's own customer care and Udyam number (consumer-protection-2026.md CP1, CP3): shown
 * to customers on the seller card.
 */
function CareFields({ party, initial }: { party: PartyView | undefined; initial: Initial }) {
  return (
    <>
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>Customer care</legend>
        <small className={HINT}>
          Your own phone and email for customers, shown on your seller card beside our support desk.
          Give at least one.
        </small>
        <div className={FIELD_ROW}>
          <label className={FIELD}>
            <span>Customer-care phone</span>
            <input
              name="carePhone"
              type="tel"
              inputMode="tel"
              maxLength={20}
              defaultValue={initial('carePhone', party?.carePhone ?? '')}
              className={HUB_CONTROL}
            />
          </label>
          <label className={FIELD}>
            <span>Customer-care email</span>
            <input
              name="careEmail"
              type="email"
              maxLength={200}
              defaultValue={initial('careEmail', party?.careEmail ?? '')}
              className={HUB_CONTROL}
            />
          </label>
        </div>
      </fieldset>
      <label className={FIELD}>
        <span>Udyam registration number (optional)</span>
        <input
          name="udyamNumber"
          maxLength={19}
          autoCapitalize="characters"
          placeholder="UDYAM-KA-00-0000000"
          defaultValue={initial('udyamNumber', party?.udyamNumber ?? '')}
          className={HUB_CONTROL}
        />
      </label>
    </>
  );
}

/** The application started on WhatsApp (whatsapp-onboarding.md §6.3) that filled the form. */
function FromWhatsapp({ wa }: { wa: WhatsappDraft }) {
  return (
    <>
      <input type="hidden" name="draft" value={wa.id} />
      <Alert tone="info" role="note" data-testid="whatsapp-filled">
        Filled in from your WhatsApp application
        {wa.documents > 0
          ? `, with ${wa.documents} document ${wa.documents === 1 ? 'photo' : 'photos'}`
          : ''}
        . Fill the address from GST records, check it, then save.
      </Alert>
    </>
  );
}

/** The business's details to save: started from the GSTIN, checked at the source on save. */
function BusinessForm({
  party,
  fill,
  wa,
  initial,
  orgName,
}: {
  party: PartyView | undefined;
  fill: GstFill | null;
  wa: WhatsappDraft | null;
  initial: Initial;
  orgName: string;
}) {
  return (
    <form
      key={fill ? `gst-${fill.gstin}-${fill.outcome}` : wa ? `wa-${wa.id}` : 'saved'}
      action={saveBusiness}
      className={FORM}
    >
      {wa ? <FromWhatsapp wa={wa} /> : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className={cn(FIELD, 'sm:flex-1')}>
          <span>GSTIN</span>
          <input
            name="gstin"
            required
            autoCapitalize="characters"
            maxLength={15}
            defaultValue={fill ? fill.gstin : (wa?.gstin ?? party?.gstin ?? '')}
            aria-describedby={fill ? 'gstin-hint gst-fill-note' : 'gstin-hint'}
            className={HUB_CONTROL}
          />
        </label>
        <button type="submit" formAction={fillFromGst} formNoValidate className={hubCta('outline')}>
          Fill from GST records
        </button>
      </div>
      <p className={HINT} id="gstin-hint">
        Sellers of goods are GST-registered; the GSTIN contains your PAN. Start here: we fill your
        legal name and registered address from the GST records, and you check them.
      </p>
      <GstFillNote fill={fill} />
      <label className={FIELD}>
        <span>Legal name (as on your PAN)</span>
        <input
          name="legalName"
          defaultValue={initial('legalName', wa?.legalName ?? party?.legalName ?? orgName)}
          required
          maxLength={200}
          className={HUB_CONTROL}
        />
        <FromGst shown={fromGst(fill, 'legalName')} />
      </label>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>Business type</span>
          <select
            name="businessType"
            defaultValue={initial(
              'businessType',
              wa?.businessType ?? party?.businessType ?? 'proprietorship',
            )}
            className={HUB_CONTROL}
          >
            {Object.entries(BUSINESS_TYPES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className={FIELD}>
          <span>PAN</span>
          <input
            name="pan"
            required
            autoCapitalize="characters"
            pattern="[A-Za-z]{5}[0-9]{4}[A-Za-z]"
            defaultValue={fill?.pan ?? wa?.pan ?? undefined}
            placeholder={party ? `Ending ${party.panLast4}: enter it again` : 'ABCDE1234F'}
            className={HUB_CONTROL}
          />
          {fill?.pan ? <small className={FROM_GSTIN}>From your GSTIN</small> : null}
        </label>
      </div>
      <AddressFields address={party?.registeredAddress} fill={fill} initial={initial} />
      <CareFields party={party} initial={initial} />
      <div>
        <button type="submit" className={hubCta('brand')}>
          Save and check PAN and GST
        </button>
      </div>
    </form>
  );
}

/** The saved details, for a seller past its draft or a member who is not an owner. */
function BusinessFacts({ party }: { party: PartyView }) {
  const address = party.registeredAddress;
  return (
    <Facts
      items={[
        { key: 'name', label: 'Legal name', value: party.legalName },
        {
          key: 'pan',
          label: 'PAN',
          value: `Ending ${party.panLast4}${party.panVerified ? ', verified' : ''}`,
        },
        {
          key: 'gstin',
          label: 'GSTIN',
          value: `${party.gstin ?? '—'}${party.gstinVerified ? ', active' : ''}`,
        },
        {
          key: 'address',
          label: 'Registered at',
          value: address
            ? `${address.line1}, ${address.city}, ${address.state} ${address.pincode}`
            : '—',
        },
        {
          key: 'care',
          label: 'Customer care',
          value: [party.carePhone, party.careEmail].filter(Boolean).join(', ') || '—',
        },
        { key: 'udyam', label: 'Udyam number', value: party.udyamNumber ?? '—' },
      ]}
    />
  );
}

/** Where our review stands, or the button that sends the application. */
function Review({
  party,
  owner,
  businessDone,
  kycWorkingDays,
}: {
  party: PartyView | undefined;
  owner: boolean;
  businessDone: boolean;
  kycWorkingDays: number;
}) {
  if (party?.status === 'verified') {
    return (
      <p className="text-sm leading-relaxed text-ink">
        Verified{party.verifiedAt ? ` since ${day(party.verifiedAt)}` : ''}. Add{' '}
        <Link href="/locations" className={TEXT_LINK}>
          pickup addresses
        </Link>{' '}
        and ask for{' '}
        <Link href="/categories" className={TEXT_LINK}>
          categories
        </Link>{' '}
        to list your range.
      </p>
    );
  }
  if (party?.status === 'in_review') {
    return (
      <p className="text-sm leading-relaxed text-ink">
        We are checking your details and decide within {kycWorkingDays} working days.
      </p>
    );
  }
  if (owner && party?.status === 'draft') {
    return (
      <form action={submitApplication} className={STEP_FORM}>
        <Muted>
          {businessDone
            ? 'Your details are checked. Send them, and ask for categories meanwhile.'
            : 'Save your business details first; then send them.'}
        </Muted>
        <button type="submit" className={hubCta('brand')} disabled={!businessDone}>
          Send the application
        </button>
      </form>
    );
  }
  return <Muted>{party ? 'See our note above.' : 'Once your business details are saved.'}</Muted>;
}

/** The payout account's form: the bank details go to our payment partner. */
function PayoutForm({ holderName }: { holderName: string }) {
  return (
    <form action={openPayoutAccount} className={FORM}>
      <Muted>
        Your bank details go to our payment partner and are never kept by us; we keep the last four
        digits to show you.
      </Muted>
      <label className={FIELD}>
        <span>Email for payout notices</span>
        <input name="email" type="email" required className={HUB_CONTROL} />
      </label>
      <label className={FIELD}>
        <span>Account holder</span>
        <input name="holderName" required defaultValue={holderName} className={HUB_CONTROL} />
      </label>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>Account number</span>
          <input
            name="accountNumber"
            inputMode="numeric"
            required
            pattern="[0-9]{9,18}"
            className={HUB_CONTROL}
          />
        </label>
        <label className={FIELD}>
          <span>IFSC</span>
          <input
            name="ifsc"
            required
            autoCapitalize="characters"
            pattern="[A-Za-z]{4}0[A-Za-z0-9]{6}"
            className={HUB_CONTROL}
          />
        </label>
      </div>
      <div>
        <button type="submit" className={hubCta('brand')}>
          Open the payout account
        </button>
      </div>
    </form>
  );
}

export default async function OnboardingPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/onboarding');
  const [view, places, asked, settings, standing, authority] = await Promise.all([
    network(seller),
    locations(seller),
    categories(seller),
    hubSettings(),
    readiness(seller),
    invoicingAuthority(seller),
  ]);
  const steps = onboardingSteps({
    network: view,
    locations: places,
    categories: asked,
    authority,
  });
  const next = nextStep(steps);
  const party = view?.party;
  const draft = !party || party.status === 'draft';
  const businessDone = steps[0]?.state === 'done';
  const owner = seller.isOwner;
  // "Fill from GST records" came back (gst-services.md §3): the records' values, else what was typed.
  const fill = owner && draft ? await gstFillOf(seller.token, params) : null;
  const initial: Initial = (name, saved) =>
    fill ? (fill.values[name as GstField] ?? kept(params, name) ?? '') : saved;
  // An application started on WhatsApp (whatsapp-onboarding.md §6.3): the form is filled from it;
  // the seller checks it, adds the address and saves it through the usual route.
  const wa = owner && draft ? await whatsappDraftOf(seller.token, params.draft) : null;

  return (
    <Page>
      <HubHead
        title="Onboarding"
        lede={
          view?.eligibility.eligible
            ? 'You are verified and your payout account is active.'
            : 'Verified sellers with an active payout account sell on the storefront. Here is what is left.'
        }
      />
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      {party?.statusNote && ['rejected', 'suspended', 'draft'].includes(party.status) ? (
        <Alert tone="warning" role="note">
          Our note: {party.statusNote}
        </Alert>
      ) : null}
      <Surface>
        <Steps steps={steps} next={next} />
        {owner ? null : <Muted>Only the business’s owners change these details.</Muted>}
      </Surface>
      <Readiness view={standing} />

      <Panel id="business" title="Business details">
        {owner && draft ? (
          <BusinessForm
            party={party}
            fill={fill}
            wa={wa}
            initial={initial}
            orgName={seller.org.name}
          />
        ) : party ? (
          <BusinessFacts party={party} />
        ) : (
          <Muted>An owner of the business adds these.</Muted>
        )}
      </Panel>

      <Panel id="review" title="Our review">
        <Review
          party={party}
          owner={owner}
          businessDone={businessDone}
          kycWorkingDays={settings.kycWorkingDays}
        />
      </Panel>

      {/* FG-06: the written authority to invoice in the seller's name, and its turnover band. */}
      {party ? (
        <InvoicingPanels
          view={authority}
          owner={owner}
          business={party.legalName}
          from="/onboarding"
        />
      ) : null}

      <Panel id="payout" title="Payout account">
        {owner && party?.status === 'verified' && party.payoutStatus === 'none' ? (
          <PayoutForm holderName={party.legalName} />
        ) : (
          <Muted>{steps[4]?.detail}</Muted>
        )}
      </Panel>
    </Page>
  );
}
