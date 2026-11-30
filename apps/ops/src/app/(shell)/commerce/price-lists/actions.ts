'use server';
// Loading and changing an anchor seller's price list for a city (materials-orders.md §5, D16):
// one item from the form, or up to 500 pasted as CSV. Checked here first; core-api checks the
// seller, the variants and the prices again and audits every change.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { errorCode, errorText, withQuery } from '../../../../lib/messages';
import {
  ORG_ID,
  parsePriceCsv,
  parsePriceItem,
  type CsvProblem,
  type PriceItemInput,
} from '../../../../lib/price-list';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const PAGE = '/commerce/price-lists';
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** The seller and city from the form; null when either is not valid. */
function placeOf(form: FormData) {
  const sellerOrgId = text(form, 'sellerOrgId');
  const city = text(form, 'city');
  if (!ORG_ID.test(sellerOrgId) || city.length < 2 || city.length > 100) return null;
  return { sellerOrgId, city };
}

async function save(sellerOrgId: string, city: string, items: PriceItemInput[]) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:manage')) return { code: 'forbidden', message: undefined };
  const { error } = await coreApi(staff.token).PUT('/admin/commerce/price-list', {
    body: { sellerOrgId, city, items },
  });
  if (!error) return null;
  const code = errorCode(error);
  // core-api's own words name the unknown variants; worth showing as they are.
  const message = code === 'VARIANT_NOT_FOUND' ? error.error.message : undefined;
  return { code, message };
}

export async function savePriceItem(form: FormData) {
  const place = placeOf(form);
  if (!place) redirect(withQuery(PAGE, { error: 'form' }));
  const { sellerOrgId, city } = place;
  const back = (params: Record<string, string | undefined>): never =>
    redirect(`${withQuery(PAGE, { sellerOrgId, city, ...params })}#one-item`);
  const parsed = parsePriceItem({
    variantId: text(form, 'variantId'),
    price: text(form, 'price'),
    unit: text(form, 'unit'),
    minQuantity: text(form, 'minQuantity'),
    status: text(form, 'status'),
  });
  if (!parsed.ok) back({ error: 'price_item' });
  else {
    const refused = await save(sellerOrgId, city, [parsed.item]);
    if (refused) back({ error: refused.code });
  }
  revalidatePath(PAGE);
  back({ notice: 'price_saved' });
}

export interface CsvResult {
  ok: boolean;
  message: string;
  problems: CsvProblem[];
}

export async function savePriceCsv(
  _previous: CsvResult | null,
  form: FormData,
): Promise<CsvResult> {
  const place = placeOf(form);
  if (!place) return { ok: false, message: errorText('form')!, problems: [] };
  const { items, problems } = parsePriceCsv(String(form.get('csv') ?? ''));
  if (problems.length > 0) {
    return {
      ok: false,
      message: 'Nothing was sent: fix the lines below and check again.',
      problems,
    };
  }
  const refused = await save(place.sellerOrgId, place.city, items);
  if (refused) {
    return {
      ok: false,
      message: refused.message
        ? `${errorText(refused.code)} ${refused.message}`
        : errorText(refused.code)!,
      problems: [],
    };
  }
  revalidatePath(PAGE);
  return {
    ok: true,
    message: `Saved ${items.length} ${items.length === 1 ? 'item' : 'items'} for ${place.city}. New orders use these prices; placed orders keep theirs.`,
    problems: [],
  };
}
