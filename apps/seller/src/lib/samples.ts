// A seller's samples of an offer (docs/design/samples.md S1, §4): its own sample price before GST,
// how many samples it has, whether it delivers them the next working day in the launch city, and
// whether they are offered now. Buyers take up to five samples an order, delivered free and never
// returnable; the platform refunds the buyer's fee when they order the product, so the seller
// keeps its sample price.
import { nextDayCitiesOf } from '@platform/contracts/cities';
import { paiseFromRupees, rupees } from './format';
import { HUB_SETTING_DEFAULTS } from './public-settings';

/** A sample costs a paisa to `commerce.samples.max_price_paise` before GST (samples.md Q4). */
const SHIPPED_SAMPLE_MAX_PAISE = HUB_SETTING_DEFAULTS.sampleMaxPaise;
export const MAX_SAMPLE_STOCK = 100_000;

export interface SampleBody {
  pricePaise: string;
  stock: number;
  nextDay: boolean;
  active: boolean;
}

/** The sample form read into the API's body, or the field that is wrong. */
export function sampleBody(
  fields: Record<string, string>,
  maxPaise: number = SHIPPED_SAMPLE_MAX_PAISE,
): { body: SampleBody } | { error: string } {
  const pricePaise = paiseFromRupees(fields['samplePrice'] ?? '');
  if (!pricePaise || BigInt(pricePaise) > BigInt(maxPaise)) return { error: 'sample_price' };
  const raw = (fields['sampleStock'] ?? '').trim();
  const stock = /^\d{1,6}$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(stock) || stock > MAX_SAMPLE_STOCK) return { error: 'sample_stock' };
  return {
    body: {
      pricePaise,
      stock,
      nextDay: fields['sampleNextDay'] === 'on',
      active: fields['sampleActive'] === 'on',
    },
  };
}

/** The shipped next-day sample city, until the setting says otherwise (R2-75). */
export const SAMPLE_NEXT_DAY_CITIES = ['Bengaluru'] as const;

/** "Bengaluru", "Bengaluru or Chennai", "Bengaluru, Chennai or Pune". */
export const citiesText = (cities: readonly string[]): string =>
  cities.length <= 1
    ? (cities[0] ?? '')
    : `${cities.slice(0, -1).join(', ')} or ${cities[cities.length - 1]}`;

/**
 * The next-day sample cities in a public settings answer (R2-75), read as the site reads them
 * (`@platform/contracts/cities`); the shipped one when missing or unusable. core-api refuses an
 * empty list, so the shipped city stands in only when it cannot answer.
 */
export function nextDayCitiesFrom(values: Readonly<Record<string, unknown>>): string[] {
  return nextDayCitiesOf(values['commerce.samples.next_day_cities']) ?? [...SAMPLE_NEXT_DAY_CITIES];
}

/** One line on what the offer's samples are now. */
export function sampleSummary(
  sample: {
    pricePaise: string;
    stock: number;
    nextDay: boolean;
    status: 'active' | 'paused';
  } | null,
  nextDayCities: readonly string[] = SAMPLE_NEXT_DAY_CITIES,
): string {
  if (!sample) return 'No samples offered. Buyers who see one first order with more confidence.';
  const parts = [
    `${rupees(sample.pricePaise)} a sample before GST`,
    sample.stock === 0 ? 'none left' : `${sample.stock.toLocaleString('en-IN')} left`,
    sample.nextDay
      ? `next working day in ${citiesText(nextDayCities)}`
      : 'with your usual dispatch days',
  ];
  return `${sample.status === 'paused' ? 'Paused: ' : ''}${parts.join(' · ')}.`;
}
