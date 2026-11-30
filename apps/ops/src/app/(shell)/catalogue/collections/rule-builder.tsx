'use client';
// Curated or smart (docs/design/recommendations.md RC5): a collection is a list Ops order, or a
// search rule Search answers at read time, in stock only. The switch shows one side of the editor;
// both post with its form and the server takes the chosen one. The rule builder offers Search's own
// filters: a category, that category's facets (its own and inherited), brands, a price range in
// rupees, a sort and how many to show; core-api's refusal marks each field it names.
// In the admin's look (TF-UI-40): the kit's fields, ticks and radios at the admin's sizes.
import { useState, type ReactNode } from 'react';
import { CHECK, CHECK_BOX, FIELDSET, HINT, LEGEND } from '../../../../components/ds';
import { Input, Select } from '../../../../components/kit';
import {
  RULE_LIMIT_DEFAULT,
  RULE_LIMIT_MAX,
  RULE_SORTS,
  type CollectionRule,
  type RuleCategory,
  type RuleFacet,
} from '../../../../lib/collection-rules';
import { rupeesInput } from '../../../../lib/money';

export type CollectionKind = 'curated' | 'smart';

const KINDS: { value: CollectionKind; label: string; hint: string }[] = [
  { value: 'curated', label: 'Curated', hint: 'Products you choose, in your order.' },
  {
    value: 'smart',
    label: 'Smart (by rule)',
    hint: 'What Search finds for a rule, in stock now; it keeps up as products and stock change.',
  },
];

/** One side of the switch: a bare fieldset (no display of its own, so `hidden` hides it). */
// i18n-ignore: class names
const PANEL = 'm-0 min-w-0 border-0 p-0';

/** The fields of a side or of the rule, one under the other, as wide as their card. */
// i18n-ignore: class names
const FIELDS = 'flex min-w-0 flex-col gap-4';

export function CollectionKindSwitch({
  initial,
  curated,
  smart,
}: {
  initial: CollectionKind;
  curated: ReactNode;
  smart: ReactNode;
}) {
  const [kind, setKind] = useState(initial);
  return (
    <>
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>What it holds</legend>
        {KINDS.map((k) => (
          <label key={k.value} className={CHECK}>
            <input
              type="radio"
              name="kind"
              value={k.value}
              checked={kind === k.value}
              onChange={() => setKind(k.value)}
              className={CHECK_BOX}
            />
            <span>
              {k.label} <span className={HINT}>· {k.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {/* Disabled when hidden, so the other side's fields neither post nor hold up the submit. */}
      <fieldset hidden={kind !== 'curated'} disabled={kind !== 'curated'} className={PANEL}>
        <div className={FIELDS}>{curated}</div>
      </fieldset>
      <fieldset hidden={kind !== 'smart'} disabled={kind !== 'smart'} className={PANEL}>
        {smart}
      </fieldset>
    </>
  );
}

const errorId = (field: string) => `rule-error-${field}`;

const FieldError = ({ field, text }: { field: string; text: string | undefined }) =>
  text ? (
    <span id={errorId(field)} className="flex gap-1 text-sm text-danger-fg">
      <span aria-hidden="true">!</span>
      {text}
    </span>
  ) : null;

/** A group's error wiring: marked invalid and described by its message, when it has one. */
const groupError = (field: string, text: string | undefined) =>
  text ? { 'aria-invalid': true, 'aria-describedby': errorId(field) } : {};

const optionText = (value: string) =>
  value.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** One facet as Search filters by it: ticks for a closed list, else values typed with commas. */
function FacetField({
  facet,
  chosen,
  error,
}: {
  facet: RuleFacet;
  chosen: readonly string[];
  error: string | undefined;
}) {
  const options =
    facet.type === 'boolean' ? ['true', 'false'] : facet.options?.length ? facet.options : null;
  if (!options) {
    return (
      <Input
        label={facet.unit ? `${facet.label} (${facet.unit})` : facet.label}
        name={`f.${facet.key}`}
        defaultValue={chosen.join(', ')}
        hint="Any of these values, separated by commas; empty for any."
        error={error}
        autoComplete="off"
      />
    );
  }
  const field = `f.${facet.key}`;
  return (
    <fieldset className={FIELDSET} {...groupError(field, error)}>
      <legend className={LEGEND}>{facet.label}</legend>
      {options.map((option) => (
        <label key={option} className={CHECK}>
          <input
            type="checkbox"
            name={`f.${facet.key}`}
            value={option}
            defaultChecked={chosen.includes(option)}
            className={CHECK_BOX}
          />
          <span>
            {facet.type === 'boolean' ? (option === 'true' ? 'Yes' : 'No') : optionText(option)}
          </span>
        </label>
      ))}
      <FieldError field={field} text={error} />
    </fieldset>
  );
}

export function RuleBuilder({
  categories,
  rule,
  problems,
}: {
  categories: RuleCategory[];
  rule: CollectionRule | null;
  /** Text by field (`category`, `f.<key>`, `limit`…) from core-api's refusal. */
  problems: Record<string, string>;
}) {
  const [slug, setSlug] = useState(rule?.category ?? '');
  const category = categories.find((c) => c.slug === slug);
  // The saved values apply to the saved category only; another starts empty.
  const saved = rule && rule.category === slug ? rule.filters : {};
  const keys = new Set(category?.facets.map((f) => f.key));
  const gone = Object.entries(saved).filter(([key]) => !keys.has(key));
  return (
    <div className={FIELDS}>
      <Select
        label="Category"
        name="ruleCategory"
        options={categories.map((c) => ({ value: c.slug, label: c.label }))}
        placeholder="Choose a category"
        value={slug}
        onChange={(event) => setSlug(event.target.value)}
        error={problems['category']}
      />
      <div key={slug} className={FIELDS}>
        {category?.facets.map((facet) => (
          <FacetField
            key={facet.key}
            facet={facet}
            chosen={saved[facet.key] ?? []}
            error={problems[`f.${facet.key}`]}
          />
        ))}
        {gone.map(([key, values]) => (
          <fieldset
            key={key}
            className={FIELDSET}
            {...groupError(`f.${key}`, problems[`f.${key}`])}
          >
            <legend className={LEGEND}>{key}: no longer a filter of this category</legend>
            {values.map((value) => (
              <label key={value} className={CHECK}>
                <input
                  type="checkbox"
                  name={`f.${key}`}
                  value={value}
                  defaultChecked
                  className={CHECK_BOX}
                />
                <span>
                  {value} <span className={HINT}>(untick to remove)</span>
                </span>
              </label>
            ))}
            <FieldError field={`f.${key}`} text={problems[`f.${key}`]} />
          </fieldset>
        ))}
        <FieldError field="filters" text={problems['filters']} />
      </div>
      <Input
        label="Brands (optional)"
        name="ruleBrands"
        defaultValue={rule?.brands.join(', ') ?? ''}
        hint="Any of these brands, separated by commas; empty for every brand."
        error={problems['brands']}
        autoComplete="off"
      />
      <Input
        label="Price from, ₹ with GST (optional)"
        name="ruleMinPrice"
        inputMode="decimal"
        defaultValue={rule?.minPrice ? rupeesInput(rule.minPrice) : ''}
        error={problems['minPrice']}
      />
      <Input
        label="Price under, ₹ with GST (optional)"
        name="ruleMaxPrice"
        inputMode="decimal"
        defaultValue={rule?.maxPrice ? rupeesInput(rule.maxPrice) : ''}
        error={problems['maxPrice']}
      />
      <Select
        label="Order"
        name="ruleSort"
        options={Object.entries(RULE_SORTS).map(([value, label]) => ({ value, label }))}
        placeholder="Search’s default (newest first)"
        defaultValue={rule?.sort ?? ''}
        error={problems['sort']}
      />
      <Input
        label="How many to show"
        name="ruleLimit"
        type="number"
        min={1}
        max={RULE_LIMIT_MAX}
        defaultValue={rule?.limit ?? RULE_LIMIT_DEFAULT}
        hint="The catalogue settings set how many a collection may show."
        error={problems['limit']}
      />
    </div>
  );
}
