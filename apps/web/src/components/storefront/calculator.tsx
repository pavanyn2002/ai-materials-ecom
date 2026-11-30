// The product page's calculator (docs/design/storefront.md SF4, §9 Q1): a plain GET form, so it
// works before scripts load; the answer is a count first, then what it covers, then the quantity
// to price in the buy box. Without the catalogue facts it needs, it says which and does not guess.
// In the site's look (TF-UI-40): a white panel, native fields, the count large in Poppins;
// `data-slot="calc-count"` is the count's stable hook.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import { shopCalculator } from '../../i18n/messages/shop-calculator';
import { requestLocale, serverHref, serverT } from '../../i18n/server';
import {
  answerSentence,
  buyQuantity,
  calculatorTitle,
  countText,
  DEFAULT_COATS,
  DEFAULT_JOINT_MM,
  DEFAULT_WASTAGE,
  inputError,
  MAX_COATS,
  MAX_WASTAGE_PERCENT,
  type CalculatorInputs,
  type CalculatorKind,
  type CalculatorState,
} from '../../lib/storefront/calculators';
import { productPath } from '../../lib/storefront/paths';
import { CONTROL, FIELD, FIELD_ERROR, FIELDSET, LEGEND, TEXT_LINK, cta } from '../ds/styles';
import { PANEL, PANEL_TITLE } from './shop-ds';

function Field({
  name,
  label,
  value,
  hint,
}: {
  name: keyof CalculatorInputs;
  label: string;
  value: string | undefined;
  hint?: string;
}) {
  return (
    <label className={FIELD}>
      <span>
        {label}
        {hint ? <span className="font-normal text-ink-muted"> {hint}</span> : null}
      </span>
      <input
        className={CONTROL}
        name={name}
        inputMode="decimal"
        defaultValue={value ?? ''}
        autoComplete="off"
      />
    </label>
  );
}

export function Calculator({
  kind,
  title,
  slug,
  sku,
  inputs,
  state,
  offerUnit,
}: {
  kind: CalculatorKind;
  /** The product's name, for the refusal. */
  title: string;
  slug: string;
  sku: string;
  inputs: CalculatorInputs;
  state: CalculatorState;
  /** The winner's unit: a count of boxes prices only an offer sold by the box (SF4). */
  offerUnit: string | null;
}) {
  const t = serverT(shopCalculator);
  const locale = requestLocale();
  if (state.kind === 'missing') {
    return (
      <section data-ds id="calculate" className={PANEL} aria-labelledby="calc-title">
        <h2 id="calc-title" className={PANEL_TITLE}>
          {calculatorTitle(kind, locale)}
        </h2>
        <p className="text-sm leading-relaxed text-ink-muted">
          {t.rich('missing', {
            title,
            missing: state.missing.join(t('or')).toLowerCase(),
            link: (chunks) => (
              <Link href={serverHref('/#lead')} className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </p>
      </section>
    );
  }
  const unit = inputs.unit === 'sqm' ? 'sqm' : 'sqft';
  const quantity = state.kind === 'answer' ? buyQuantity(state.answer, offerUnit) : null;
  return (
    <section
      data-ds
      id="calculate"
      className={cn(PANEL, 'scroll-mt-24')}
      aria-labelledby="calc-title"
    >
      <h2 id="calc-title" className={PANEL_TITLE}>
        {calculatorTitle(kind, locale)}
      </h2>
      <form
        method="get"
        action={serverHref(`/products/${slug}#calculate`)}
        className="flex min-w-0 flex-col gap-4"
      >
        <input type="hidden" name="sku" value={sku} />
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,8rem)] items-end gap-3">
          <Field
            name="area"
            label={kind === 'paint' ? t('wallArea') : t('area')}
            value={inputs.area}
          />
          <label className={FIELD}>
            <span>{t('unit')}</span>
            <select className={CONTROL} name="unit" defaultValue={unit}>
              <option value="sqft">{t('sqft')}</option>
              <option value="sqm">{t('sqm')}</option>
            </select>
          </label>
        </div>
        {kind === 'paint' ? (
          <Field
            name="coats"
            label={t('coats')}
            value={inputs.coats}
            hint={t('coatsHint', { max: MAX_COATS, fallback: DEFAULT_COATS })}
          />
        ) : (
          <Field
            name="wastage"
            label={t('wastage')}
            value={inputs.wastage}
            hint={t('wastageHint', {
              max: MAX_WASTAGE_PERCENT,
              fallback: DEFAULT_WASTAGE[kind],
              tiles: kind === 'tiles' ? 'yes' : 'no',
            })}
          />
        )}
        {kind === 'grout' ? (
          <fieldset className={FIELDSET}>
            <legend className={LEGEND}>{t('tile')}</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field name="length" label={t('length')} value={inputs.length} />
              <Field name="width" label={t('width')} value={inputs.width} />
              <Field name="thickness" label={t('thickness')} value={inputs.thickness} />
              <Field
                name="joint"
                label={t('joint')}
                value={inputs.joint}
                hint={t('jointHint', { fallback: DEFAULT_JOINT_MM })}
              />
            </div>
          </fieldset>
        ) : null}
        <button type="submit" className={cn(cta('brand', 'md'), 'self-start')}>
          {t('workItOut')}
        </button>
      </form>
      {state.kind === 'error' ? (
        <p className={FIELD_ERROR} role="alert">
          {inputError(state.error, locale)}
        </p>
      ) : null}
      {state.kind === 'answer' ? (
        <div
          className="flex flex-col items-start gap-2 rounded-xl border border-success-border bg-success-bg p-4 text-sm text-ink"
          role="status"
          aria-live="polite"
        >
          <p data-slot="calc-count" className="font-heading text-2xl font-bold text-ink">
            {countText(state.answer, locale)}
          </p>
          <p>{answerSentence(state.answer, state.need, locale)}</p>
          {quantity ? (
            <Link
              href={serverHref(`${productPath(slug, { sku, quantity })}#buy`)}
              className={cta('outline', 'md')}
            >
              {t('price', { count: countText(state.answer, locale) })}
            </Link>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
