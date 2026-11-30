'use server';
// Ops' collections (catalogue.md §3, marketplace-operations.md §4, M3): create or save one with its
// ordered products (by id, or an exact SKU resolved here) and the category pages it shows on, and
// move it through its states. Each checks catalogue:manage, calls core-api as the staff member
// (which checks the products and categories and audits the change) and comes back with a notice
// or the refusal as a code. A smart collection (recommendations.md RC5) saves a search rule and no
// products; core-api's per-field refusal comes back as `rule=<field>:<code>,…`.
import { redirect } from 'next/navigation';
import { catalogueError } from '../../../../lib/catalogue';
import {
  apiProblems,
  encodeProblems,
  readRule,
  type RuleProblem,
} from '../../../../lib/collection-rules';
import {
  isCollectionStatus,
  productForSku,
  readCollection,
  resolveTokens,
  type ProductToken,
} from '../../../../lib/collections';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const COLLECTION_ID = /^col_[0-9A-HJKMNP-TV-Z]{26}$/;

const page = (id: string | null) =>
  id ? `/catalogue/collections/${id}` : '/catalogue/collections/new';

const back = (
  id: string | null,
  params: { notice?: NoticeCode; error?: string; kind?: string; rule?: string },
): never => redirect(withQuery(page(id), params));

/**
 * Back with the rule's problems by field, the editor on its smart side; when none of them is one
 * the builder can mark, a message that does not point at marks.
 */
const ruleRefused = (id: string | null, problems: readonly RuleProblem[]): never => {
  const rule = encodeProblems(problems);
  return back(
    id,
    rule
      ? { error: 'rule_invalid', kind: 'smart', rule }
      : { error: 'rule_refused', kind: 'smart' },
  );
};

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** The collection from the form (none for a new one), and a client for a staff member who may. */
async function context(form: FormData) {
  const raw = text(form, 'collectionId');
  if (raw && !COLLECTION_ID.test(raw)) redirect('/catalogue/collections');
  const id = raw || null;
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) back(id, { error: 'catalogue_forbidden' });
  return { id, api: coreApi(staff.token) };
}

type Api = Awaited<ReturnType<typeof context>>['api'];

/** Each SKU's product by an exact search; null for a SKU no active variant has. */
async function skuProducts(api: Api, tokens: readonly ProductToken[]) {
  const skus = [...new Set(tokens.flatMap((t) => (t.kind === 'sku' ? [t.sku] : [])))];
  const found = await Promise.all(
    skus.map(async (sku) => {
      const res = await api.GET('/admin/catalogue/products', { params: { query: { q: sku } } });
      return [sku, res.data ? productForSku(res.data.products, sku) : null] as const;
    }),
  );
  return new Map(found);
}

/** The rule builder's fields: `rule*` and every `f.<key>` value. */
const ruleOf = (form: FormData) =>
  readRule({
    category: text(form, 'ruleCategory'),
    brands: text(form, 'ruleBrands'),
    filters: [...form.entries()].flatMap(([name, value]) =>
      name.startsWith('f.') && typeof value === 'string' ? [[name.slice(2), value] as const] : [],
    ),
    minPrice: text(form, 'ruleMinPrice'),
    maxPrice: text(form, 'ruleMaxPrice'),
    sort: text(form, 'ruleSort'),
    limit: text(form, 'ruleLimit'),
  });

export async function saveCollection(form: FormData) {
  const { id, api } = await context(form);
  // Both sides of the editor are in the form; the chosen one counts.
  const smart = text(form, 'kind') === 'smart';
  const rule = smart ? ruleOf(form) : null;
  if (rule && !rule.ok) return ruleRefused(id, rule.problems);
  const read = readCollection({
    slug: text(form, 'slug'),
    title: text(form, 'title'),
    description: String(form.get('description') ?? ''),
    products: smart ? [] : form.getAll('product').map(String),
    categoryIds: form.getAll('categoryId').map(String),
    styles: form.getAll('style').map(String),
    rooms: form.getAll('room').map(String),
  });
  if (!read.ok) return back(id, { error: read.error, ...(smart ? { kind: 'smart' } : {}) });
  const resolved = resolveTokens(read.tokens, await skuProducts(api, read.tokens));
  if (!resolved.ok) return back(id, { error: resolved.error });
  const body = { ...read.body, productIds: resolved.productIds, rule: rule?.ok ? rule.rule : null };
  const res = id
    ? await api.PUT('/admin/catalogue/collections/{id}', { params: { path: { id } }, body })
    : await api.POST('/admin/catalogue/collections', { body });
  if (!res.data) {
    const code = errorCode(res.error);
    if (code === 'RULE_INVALID') return ruleRefused(id, apiProblems(res.error));
    return back(id, { error: catalogueError(code, 'collection') });
  }
  back(res.data.id, { notice: id ? 'collection_saved' : 'collection_created' });
}

export async function changeCollectionStatus(form: FormData) {
  const { id, api } = await context(form);
  const status = text(form, 'status');
  if (!id || !isCollectionStatus(status)) return back(id, { error: 'form' });
  const { error } = await api.POST('/admin/catalogue/collections/{id}/status', {
    params: { path: { id } },
    body: { status },
  });
  if (error) {
    const code = errorCode(error);
    if (code === 'RULE_INVALID') ruleRefused(id, apiProblems(error));
    back(id, { error: catalogueError(code, 'collection') });
  }
  back(id, { notice: `collection_${status}` });
}
