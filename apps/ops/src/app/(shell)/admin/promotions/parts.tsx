// The promotions pages' parts (promotions.md §2, §3, §6): the list, a promotion's status and its
// budget as spent and reserved, its terms, the form for a draft's terms, the smaller one for a
// running promotion (P7), and the moves its state allows. Server components.
// In the admin's look (TF-UI-40): the list as the admin's table, the budget bar drawn in SVG,
// the forms on the kit.
import Link from 'next/link';
import {
  CHECK,
  CHECK_BOX,
  CODE,
  FIELDSET,
  HINT,
  LEGEND,
  ROW_LINK,
  opsCta,
} from '../../../../components/ds';
import {
  Badge,
  Button,
  Input,
  Select,
  TableScroll,
  type SelectOption,
} from '../../../../components/kit';
import { Facts } from '../../../../components/order-parts';
import { Person } from '../../../../components/person';
import { istLocal } from '../../../../lib/crm-forms';
import { rupees } from '../../../../lib/money';
import { moment } from '../../../../lib/orders';
import type { Names } from '../../../../lib/people';
import {
  benefitText,
  budgetUse,
  formValues,
  KIND_OPTIONS,
  KINDS,
  MOVE_HINT,
  MOVE_LABEL,
  movesFrom,
  STATUSES,
  timing,
  usesText,
  type Promotion,
  type PromotionMove,
  type PromotionStatus,
} from '../../../../lib/promotions';
import { movePromotion, savePromotion } from './actions';

/** A form: its fields full width, one under the other, its buttons last. */
// i18n-ignore: class names
const FORM = 'flex min-w-0 flex-col gap-4';

/** A form's buttons, side by side. */
// i18n-ignore: class names
const ACTIONS = 'flex flex-wrap items-center gap-2';

export function StatusBadge({ status }: { status: PromotionStatus }) {
  const { label, tone } = STATUSES[status];
  return <Badge tone={tone}>{label}</Badge>;
}

type Money = Pick<Promotion, 'budgetPaise' | 'spentPaise' | 'reservedPaise'>;

/** The budget as a bar (spent, then reserved by open checkouts) with the amounts in words. */
export function BudgetBar({ promotion }: { promotion: Money }) {
  const use = budgetUse(promotion);
  return (
    <div className="flex min-w-48 flex-col gap-1.5">
      <svg
        aria-hidden="true"
        className="block h-2 w-full overflow-hidden rounded-full border border-border bg-surface-sunken"
      >
        <rect x="0" y="0" height="100%" width={`${use.spentPct}%`} className="fill-brand" />
        <rect
          x={`${use.spentPct}%`}
          y="0"
          height="100%"
          width={`${use.reservedPct}%`}
          className="fill-brand/40"
        />
      </svg>
      <p className={HINT}>
        {rupees(promotion.spentPaise)} spent · {rupees(promotion.reservedPaise)} reserved ·{' '}
        {rupees(use.leftPaise)} left of {rupees(promotion.budgetPaise)}
      </p>
    </div>
  );
}

/** A date with why a promotion is not given just now, if so. */
function When({ promotion, now }: { promotion: Promotion; now: Date }) {
  const note = timing(promotion, now);
  return (
    <>
      {moment(promotion.startsAt)} to {moment(promotion.endsAt)}
      {note && <span className={`block ${HINT}`}>{note}</span>}
    </>
  );
}

export function PromotionsTable({ promotions, now }: { promotions: Promotion[]; now: Date }) {
  const caption = `Promotions: ${promotions.length}`;
  return (
    <TableScroll label={caption}>
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {['Name', 'Kind', 'Code', 'Gives', 'Dates', 'Status', 'Budget', 'Uses'].map((h) => (
              <th key={h} scope="col" data-align={h === 'Uses' ? 'end' : undefined}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {promotions.map((p) => (
            <tr key={p.id}>
              <td>
                <Link href={`/admin/promotions/${p.id}`} className={ROW_LINK}>
                  {p.name}
                </Link>
              </td>
              <td>{KINDS[p.kind]}</td>
              <td>{p.code ? <code className={CODE}>{p.code}</code> : '—'}</td>
              <td>{benefitText(p.benefit)}</td>
              <td>
                <When promotion={p} now={now} />
              </td>
              <td>
                <StatusBadge status={p.status} />
              </td>
              <td>
                <BudgetBar promotion={p} />
              </td>
              <td data-align="end">{usesText(p)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

/** What the promotion applies to: category paths where known, else ids; brands by name. */
function Scope({
  promotion,
  paths,
}: {
  promotion: Promotion;
  paths: ReadonlyMap<string, string> | null;
}) {
  const categories = promotion.scope.categories ?? [];
  const brands = promotion.scope.brands ?? [];
  if (categories.length === 0 && brands.length === 0) return <>Every marketplace product</>;
  return (
    <ul className="flex flex-col gap-1">
      {categories.map((id) => (
        <li key={id}>
          {paths?.get(id) ?? <code className={CODE}>{id}</code>} and the categories below it
        </li>
      ))}
      {brands.length > 0 && <li>Brands: {brands.join(', ')}</li>}
    </ul>
  );
}

export function TermsFacts({
  promotion: p,
  paths,
  now,
  names = new Map(),
}: {
  promotion: Promotion;
  paths: ReadonlyMap<string, string> | null;
  now: Date;
  /** The maker and the one customer by name, as `peopleNames` found them. */
  names?: Names;
}) {
  return (
    <Facts
      rows={[
        ['Gives', benefitText(p.benefit)],
        ['Kind', KINDS[p.kind]],
        [
          'Coupon code',
          p.code ? (
            <code key="c" className={CODE}>
              {p.code}
            </code>
          ) : null,
        ],
        [
          'Minimum cart',
          p.minGoodsPaise === '0'
            ? 'None'
            : `${rupees(p.minGoodsPaise)} of eligible goods with GST`,
        ],
        ['Applies to', <Scope key="s" promotion={p} paths={paths} />],
        ['Runs', <When key="w" promotion={p} now={now} />],
        ['Uses per customer', String(p.perCustomer)],
        ['Uses in all', p.totalUses === null ? 'No limit beyond the budget' : String(p.totalUses)],
        [
          'For one customer',
          p.ownerRef ? <Person key="o" id={p.ownerRef} names={names} role="Customer" /> : 'Anyone',
        ],
        [
          'Made',
          <span key="m">
            {moment(p.createdAt)} by <Person id={p.createdBy} names={names} />
          </span>,
        ],
      ]}
    />
  );
}

export function BudgetFacts({ promotion: p }: { promotion: Promotion }) {
  const use = budgetUse(p);
  return (
    <>
      <BudgetBar promotion={p} />
      <Facts
        rows={[
          ['Budget', rupees(p.budgetPaise)],
          ['Spent', rupees(p.spentPaise)],
          ['Reserved by open checkouts', rupees(p.reservedPaise)],
          ['Left', rupees(use.leftPaise)],
          ['Uses', usesText(p)],
        ]}
      />
    </>
  );
}

/** The promotion this form changes, and the version the page showed (STALE if it moved on). */
const Hidden = ({ promotion }: { promotion: Promotion }) => (
  <>
    <input type="hidden" name="promotionId" value={promotion.id} />
    <input type="hidden" name="version" value={promotion.version} />
  </>
);

const DATE_HINT = 'India time.';

/** Categories ticked from the catalogue's tree, or typed as ids for staff who do not read it. */
function CategoriesField({
  choices,
  value,
  chosen,
}: {
  choices: SelectOption[] | null;
  value: string;
  chosen: readonly string[];
}) {
  if (!choices) {
    return (
      <Input
        label="Categories (optional)"
        name="categories"
        defaultValue={value}
        hint="Category ids (cat_…) separated by commas; each takes in the categories below it. Empty with no brands: every product."
      />
    );
  }
  const ticked = new Set(chosen);
  return (
    <fieldset className={FIELDSET}>
      <legend className={LEGEND}>
        Categories (optional; each takes in the categories below it)
      </legend>
      {choices.length === 0 ? (
        <p className={HINT}>The catalogue has no categories yet.</p>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {choices.map((option) => (
            <label key={option.value} className={CHECK}>
              <input
                type="checkbox"
                name="categories"
                value={option.value}
                defaultChecked={ticked.has(option.value)}
                className={CHECK_BOX}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

/** A new promotion's terms, or a draft's: all of them may change until it is activated. */
export function PromotionForm({
  promotion,
  categories,
}: {
  promotion?: Promotion | undefined;
  categories: SelectOption[] | null;
}) {
  const v = formValues(promotion);
  return (
    <form action={savePromotion} className={FORM}>
      {promotion && <Hidden promotion={promotion} />}
      <Input
        label="Name"
        name="name"
        required
        minLength={3}
        maxLength={80}
        defaultValue={v.name}
        hint="Customers see it in the cart and on their order."
      />
      <Select label="Kind" name="kind" defaultValue={v.kind} options={KIND_OPTIONS} />
      <Input
        label="Coupon code"
        name="code"
        maxLength={20}
        pattern="[A-Za-z0-9]{4,20}"
        autoCapitalize="characters"
        defaultValue={v.code}
        hint="Coupons only: 4 to 20 letters and digits, kept in capitals. Empty for the other kinds."
      />
      <Input
        label="Discount, percent"
        name="percent"
        inputMode="decimal"
        placeholder="10"
        defaultValue={v.percent}
        hint="Above 0 and at most 90, with at most two decimals. Empty for a fixed amount."
      />
      <Input
        label="Cap on the percentage, rupees (optional)"
        name="cap"
        inputMode="decimal"
        placeholder="500"
        defaultValue={v.cap}
        hint="The most a percentage gives on one checkout. Empty: no cap."
      />
      <Input
        label="Fixed discount, rupees"
        name="amount"
        inputMode="decimal"
        placeholder="200"
        defaultValue={v.amount}
        hint="Instead of a percentage, never both. At most the eligible goods."
      />
      <Input
        label="No-cost EMI plan lengths, months"
        name="tenures"
        maxLength={40}
        placeholder="3, 6"
        defaultValue={v.tenures}
        hint="No-cost EMI only: from 3, 6, 9, 12, 18 and 24. We pay the bank’s interest on these plans from the budget; empty for the other kinds."
      />
      <Input
        label="Minimum cart, rupees (optional)"
        name="minimum"
        inputMode="decimal"
        defaultValue={v.minimum}
        hint="The eligible goods, with GST, a cart needs. Empty: no minimum."
      />
      <CategoriesField
        choices={categories}
        value={v.categories}
        chosen={promotion?.scope.categories ?? []}
      />
      <Input
        label="Brands (optional)"
        name="brands"
        maxLength={4100}
        defaultValue={v.brands}
        hint="Separated by commas, as the catalogue names them, at most 50. Empty with no categories: every product."
      />
      <Input
        label="Starts"
        name="startsAt"
        type="datetime-local"
        required
        defaultValue={v.startsAt}
        hint={DATE_HINT}
      />
      <Input
        label="Ends"
        name="endsAt"
        type="datetime-local"
        required
        defaultValue={v.endsAt}
        hint={`${DATE_HINT} After the start; once it is running, the end can only move later.`}
      />
      <Input
        label="Budget, rupees"
        name="budget"
        required
        inputMode="decimal"
        placeholder="50000"
        defaultValue={v.budget}
        hint="The most the platform spends on it. Checkouts stop getting it once the budget is used."
      />
      <Input
        label="Uses per customer"
        name="perCustomer"
        type="number"
        required
        min={1}
        max={100}
        defaultValue={v.perCustomer}
      />
      <Input
        label="Uses in all (optional)"
        name="totalUses"
        type="number"
        min={1}
        max={10_000_000}
        defaultValue={v.totalUses}
        hint="Empty: no limit beyond the budget."
      />
      <Input
        label="For one customer only (optional)"
        name="ownerRef"
        maxLength={30}
        pattern="usr_[0-9A-HJKMNP-TV-Z]{26}"
        defaultValue={v.ownerRef}
        hint="A customer’s account id (usr_…): only they can use it. Empty: anyone."
      />
      <div className={ACTIONS}>
        <Button type="submit">{promotion ? 'Save the draft' : 'Save as a draft'}</Button>
        <Link
          href={promotion ? `/admin/promotions/${promotion.id}` : '/admin/promotions'}
          className={opsCta('ghost')}
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}

/** P7: a running promotion changes only its name, its end (later) and its budget (higher). */
export function RunningForm({ promotion }: { promotion: Promotion }) {
  const v = formValues(promotion);
  return (
    <form action={savePromotion} className={FORM}>
      <Hidden promotion={promotion} />
      <Input label="Name" name="name" required minLength={3} maxLength={80} defaultValue={v.name} />
      <Input
        label="Ends"
        name="endsAt"
        type="datetime-local"
        required
        min={istLocal(promotion.endsAt)}
        defaultValue={v.endsAt}
        hint={`${DATE_HINT} Only later than ${moment(promotion.endsAt)}.`}
      />
      <Input
        label="Budget, rupees"
        name="budget"
        required
        inputMode="decimal"
        defaultValue={v.budget}
        hint={`Only higher: at least ${rupees(promotion.budgetPaise)}.`}
      />
      <div className={ACTIONS}>
        <Button type="submit">Save changes</Button>
      </div>
    </form>
  );
}

const MOVE_VARIANT: Record<PromotionMove, 'primary' | 'secondary' | 'danger'> = {
  activate: 'primary',
  pause: 'secondary',
  resume: 'primary',
  end: 'danger',
};

/** The moves the promotion's state allows (§3), each with what it does. */
export function MoveForms({ promotion }: { promotion: Promotion }) {
  const moves = movesFrom(promotion.status);
  if (moves.length === 0) {
    return <p className={HINT}>Ended: it is no longer given and does not change.</p>;
  }
  return (
    <div className="flex flex-col divide-y divide-border">
      {moves.map((move) => (
        <form
          key={move}
          action={movePromotion}
          className="flex flex-col items-start gap-2 py-4 first:pt-0 last:pb-0"
        >
          <Hidden promotion={promotion} />
          <input type="hidden" name="move" value={move} />
          <p className={HINT}>{MOVE_HINT[move]}</p>
          <Button type="submit" variant={MOVE_VARIANT[move]}>
            {MOVE_LABEL[move]}
          </Button>
        </form>
      ))}
    </div>
  );
}
