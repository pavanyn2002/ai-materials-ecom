// The fields of a seller's promotion and of a sponsored campaign (seller-promotions.md §6,
// sponsored-placement.md §3; offers-marketing-screens.md): one set of fields for a new one and for
// a draft's edit, filled from the saved one when editing; and the short form a running one keeps
// (its name, end, budget and bids). In the look of Seller Hub's other forms (TF-UI-40).
import { CHECK, CHECK_BOX, FIELDSET, FIELD_ROW, Field, HINT, HUB_CONTROL, LEGEND } from './ds';
import { rupees } from '../lib/format';

interface OfferChoice {
  id: string;
  title: string;
  sku: string;
  pricePaise: string;
}

/** A promotion's values as the form shows them. */
export interface PromotionDefaults {
  name: string;
  kind: string;
  code: string;
  benefitKind: string;
  percent: string;
  cap: string;
  amount: string;
  minimum: string;
  starts: string;
  ends: string;
  budget: string;
  perCustomer: number;
  totalUses: string;
  offerIds: readonly string[];
}

/** The offers a choice of checkboxes lists: the first 50, and any already chosen. */
function choices(listed: readonly OfferChoice[], chosen: readonly string[]): OfferChoice[] {
  const first = listed.slice(0, 50);
  const extra = listed.slice(50).filter((o) => chosen.includes(o.id));
  return [...first, ...extra];
}

export function PromotionFieldset({
  codePrefix,
  listed,
  values,
}: {
  codePrefix: string;
  listed: readonly OfferChoice[];
  values: PromotionDefaults;
}) {
  return (
    <>
      <div className={FIELD_ROW}>
        <Field label="Name buyers see">
          <input
            name="name"
            required
            minLength={3}
            maxLength={80}
            defaultValue={values.name}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="How buyers get it">
          <select name="kind" defaultValue={values.kind} className={HUB_CONTROL}>
            <option value="automatic">Automatically, in every cart</option>
            <option value="coupon">With a coupon code</option>
          </select>
        </Field>
        <Field
          label="Coupon code (for a coupon)"
          hint={`Your codes start with ${codePrefix}; we add it if you leave it out.`}
        >
          <input
            name="code"
            maxLength={20}
            pattern="[A-Za-z0-9]{2,20}"
            autoCapitalize="characters"
            placeholder={`${codePrefix}TILES`}
            defaultValue={values.code}
            className={HUB_CONTROL}
          />
        </Field>
        <input type="hidden" name="codePrefix" value={codePrefix} />
      </div>
      <div className={FIELD_ROW}>
        <Field label="Discount">
          <select name="benefitKind" defaultValue={values.benefitKind} className={HUB_CONTROL}>
            <option value="percent">A percentage</option>
            <option value="amount">An amount in rupees</option>
          </select>
        </Field>
        <Field label="Percentage off">
          <input
            name="percent"
            inputMode="decimal"
            placeholder="10"
            defaultValue={values.percent}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="At most, ₹ (optional)">
          <input name="cap" inputMode="decimal" defaultValue={values.cap} className={HUB_CONTROL} />
        </Field>
        <Field label="Amount off, ₹">
          <input
            name="amount"
            inputMode="decimal"
            defaultValue={values.amount}
            className={HUB_CONTROL}
          />
        </Field>
      </div>
      <p className={HINT}>
        Off the price before GST of the offers it covers; GST is on the lower price.
      </p>
      {listed.length > 0 ? (
        <fieldset className={FIELDSET}>
          <legend className={LEGEND}>Offers it covers (none ticked: all your offers)</legend>
          {choices(listed, values.offerIds).map((o) => (
            <label key={o.id} className={CHECK}>
              <input
                type="checkbox"
                name="offerIds"
                value={o.id}
                defaultChecked={values.offerIds.includes(o.id)}
                className={CHECK_BOX}
              />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {o.title} ({o.sku}) · {rupees(o.pricePaise)}
              </span>
            </label>
          ))}
        </fieldset>
      ) : null}
      <div className={FIELD_ROW}>
        <Field label="Starts on">
          <input
            name="starts"
            type="date"
            required
            defaultValue={values.starts}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="Last day">
          <input
            name="ends"
            type="date"
            required
            defaultValue={values.ends}
            className={HUB_CONTROL}
          />
        </Field>
      </div>
      <div className={FIELD_ROW}>
        <Field label="Budget, ₹" hint="The most you give away with it; it stops when that is used.">
          <input
            name="budget"
            inputMode="decimal"
            required
            defaultValue={values.budget}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="Least order of these offers, ₹ (optional)">
          <input
            name="minimum"
            inputMode="decimal"
            defaultValue={values.minimum}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="Uses per buyer">
          <input
            name="perCustomer"
            type="number"
            min={1}
            max={100}
            defaultValue={values.perCustomer}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="Uses in all (optional)">
          <input
            name="totalUses"
            type="number"
            min={1}
            defaultValue={values.totalUses}
            className={HUB_CONTROL}
          />
        </Field>
      </div>
    </>
  );
}

/** A campaign's values as the form shows them. */
export interface CampaignDefaults {
  name: string;
  offerIds: readonly string[];
  keywords: string;
  keywordBid: string;
  categoryId: string;
  categoryBid: string;
  budget: string;
  starts: string;
  ends: string;
}

interface CategoryChoice {
  categoryId: string;
  name?: string | null | undefined;
}

export function CampaignFieldset({
  listed,
  approved,
  values,
}: {
  listed: readonly OfferChoice[];
  approved: readonly CategoryChoice[];
  values: CampaignDefaults;
}) {
  return (
    <>
      <Field label="Campaign name">
        <input
          name="name"
          required
          minLength={3}
          maxLength={80}
          defaultValue={values.name}
          className={HUB_CONTROL}
        />
      </Field>
      {listed.length > 0 ? (
        <fieldset className={FIELDSET}>
          <legend className={LEGEND}>Products it advertises (your offers)</legend>
          {choices(listed, values.offerIds).map((o) => (
            <label key={o.id} className={CHECK}>
              <input
                type="checkbox"
                name="offerIds"
                value={o.id}
                defaultChecked={values.offerIds.includes(o.id)}
                className={CHECK_BOX}
              />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {o.title} ({o.sku})
              </span>
            </label>
          ))}
        </fieldset>
      ) : null}
      <div className={FIELD_ROW}>
        <Field label="Keywords" hint="Comma-separated; an ad shows when a search has every word.">
          <input
            name="keywords"
            maxLength={1000}
            placeholder="marine plywood, bwp ply"
            defaultValue={values.keywords}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="Bid per click for these keywords, ₹">
          <input
            name="keywordBid"
            inputMode="decimal"
            placeholder="5"
            defaultValue={values.keywordBid}
            className={HUB_CONTROL}
          />
        </Field>
      </div>
      <div className={FIELD_ROW}>
        <Field label="Category (optional)">
          <select name="categoryId" defaultValue={values.categoryId} className={HUB_CONTROL}>
            <option value="">None</option>
            {approved.map((c) => (
              <option key={c.categoryId} value={c.categoryId}>
                {c.name ?? c.categoryId}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Bid per click for the category, ₹">
          <input
            name="categoryBid"
            inputMode="decimal"
            placeholder="3"
            defaultValue={values.categoryBid}
            className={HUB_CONTROL}
          />
        </Field>
      </div>
      <p className={HINT}>
        Bids are from ₹2 to ₹1,000 a click. You pay the next bid below yours, at least ₹2.
      </p>
      <div className={FIELD_ROW}>
        <Field
          label="Daily budget, ₹"
          hint="At least your highest bid; ads stop for the day when it is spent."
        >
          <input
            name="budget"
            inputMode="decimal"
            required
            defaultValue={values.budget}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="Starts on">
          <input
            name="starts"
            type="date"
            required
            defaultValue={values.starts}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="Last day (optional)">
          <input name="ends" type="date" defaultValue={values.ends} className={HUB_CONTROL} />
        </Field>
      </div>
    </>
  );
}
