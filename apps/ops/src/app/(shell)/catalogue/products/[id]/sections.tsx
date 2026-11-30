// A product as Ops read it (catalogue.md §2): its facts, what stops it being published (problems,
// in core-api's words, with the field), its quality score's deductions, its variants, and what
// is frequently bought with it (recommendations.md §4).
// In the admin's look (TF-UI-40): kit cards, the tables flush in theirs, the lists as stacks.
import Link from 'next/link';
import { CODE, HINT, ROW_LINK } from '../../../../../components/ds';
import { Badge, Card, TableScroll } from '../../../../../components/kit';
import { Facts } from '../../../../../components/order-parts';
import {
  attributeText,
  qualityTone,
  type Product,
  type ProductView,
} from '../../../../../lib/catalogue';
import { runText, type FbtRow, type FbtRun } from '../../../../../lib/fbt';
import { rupees } from '../../../../../lib/money';
import { calendarDay, moment } from '../../../../../lib/orders';

export function ProductFacts({ product, category }: { product: Product; category: string }) {
  return (
    <Card title="Product">
      <Facts
        rows={[
          ['Brand', product.brand || null],
          ['Category', category],
          [
            'Slug',
            <code key="s" className={CODE}>
              {product.slug}
            </code>,
          ],
          ['HSN', product.hsn],
          ['Description', product.description || null],
          ['Generic name', product.genericName],
          ['Manufacturer', product.manufacturerName],
          ['Country of origin', product.countryOfOrigin],
          ['Importer', product.importerName],
          [
            'BIS',
            product.bisNumber
              ? `${product.bisNumber}${product.bisValidUntil ? `, valid until ${calendarDay(product.bisValidUntil)}` : ''}`
              : null,
          ],
          ['Images', product.imageIds.length > 0 ? String(product.imageIds.length) : 'None'],
          ['Published', product.publishedAt ? moment(product.publishedAt) : 'Never'],
          ['Last change', `${moment(product.updatedAt)} (version ${product.version})`],
        ]}
      />
    </Card>
  );
}

export function ProblemsCard({ problems }: { problems: ProductView['problems'] }) {
  return (
    <Card
      title="Problems"
      description="What stops this product being published, as the catalogue checks it."
    >
      {problems.length === 0 ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-ink">
          <Badge tone="success">None</Badge> Nothing stops it being published.
        </p>
      ) : (
        <ul className="flex flex-col gap-3 text-sm text-ink">
          {problems.map((p) => (
            <li key={`${p.field}:${p.code}`} className="flex flex-col gap-0.5">
              {p.message}
              <span className={HINT}>
                In <code className={CODE}>{p.field}</code>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function QualityCard({ quality }: { quality: ProductView['quality'] }) {
  return (
    <Card
      title="Quality score"
      description="How complete the listing is; it ranks the product in search, not whether it sells."
    >
      <p>
        <Badge tone={qualityTone(quality.score)}>{quality.score}/100</Badge>
      </p>
      {quality.deductions.length > 0 && (
        <ul className="flex flex-col gap-2 text-sm text-ink">
          {quality.deductions.map((d) => (
            <li key={d.code}>
              <strong className="font-semibold tabular-nums">−{d.points}</strong> {d.message}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** A quiet line in a flush card, in place of its table. */
// i18n-ignore: class names
const EMPTY_NOTE = `${HINT} px-5 py-4`;

const shipping = (v: Product['variants'][number]) => {
  const dims = [v.shippingLengthMm, v.shippingWidthMm, v.shippingHeightMm];
  const weight = v.shippingWeightGrams === null ? null : `${v.shippingWeightGrams} g`;
  const size = dims.every((d) => d !== null) ? `${dims.join(' × ')} mm` : null;
  return [weight, size].filter(Boolean).join(', ') || '—';
};

export function VariantsCard({ variants }: { variants: Product['variants'] }) {
  return (
    <Card
      title="Variants"
      description="What sellers offer: each SKU with its own price and stock."
      flush
    >
      {variants.length === 0 ? (
        <p className={EMPTY_NOTE}>No variants yet: add them through the catalogue import.</p>
      ) : (
        <TableScroll label={`Variants: ${variants.length}`}>
          <table>
            <caption>Variants: {variants.length}</caption>
            <thead>
              <tr>
                <th scope="col">SKU</th>
                <th scope="col">State</th>
                <th scope="col">Attributes</th>
                <th scope="col" data-align="end">
                  MRP
                </th>
                <th scope="col">Net quantity</th>
                <th scope="col">GTIN</th>
                <th scope="col">Shipping</th>
              </tr>
            </thead>
            <tbody>
              {variants.map((v) => (
                <tr key={v.id}>
                  <td>
                    <code className={CODE}>{v.sku}</code>
                  </td>
                  <td>
                    <Badge tone={v.status === 'active' ? 'success' : 'neutral'}>
                      {v.status === 'active' ? 'Active' : 'Discontinued'}
                    </Badge>
                  </td>
                  <td>{attributeText(v.attributes)}</td>
                  <td data-align="end">{v.mrpPaise ? rupees(v.mrpPaise) : '—'}</td>
                  <td>
                    {v.netQuantity ? `${v.netQuantity} ${v.netQuantityUnit ?? ''}`.trim() : '—'}
                  </td>
                  <td>{v.gtin ?? '—'}</td>
                  <td>{shipping(v)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </Card>
  );
}

/** The pairs behind the storefront's "Frequently bought together" rail, from the nightly run. */
export function FbtCard({ run, rows }: { run: FbtRun | null; rows: FbtRow[] | null }) {
  const description = run
    ? `${runText(run)} The storefront shows those in stock now, most baskets first.`
    : 'Counted each night from delivered marketplace orders; no run has finished yet.';
  return (
    <Card title="Frequently bought together" description={description} flush>
      {rows === null ? (
        <p className={EMPTY_NOTE}>The pairs could not be read just now; refresh to try again.</p>
      ) : rows.length === 0 ? (
        <p className={EMPTY_NOTE}>
          No product was bought with this one in 3 or more baskets in the window.
        </p>
      ) : (
        <TableScroll label={`Bought together: ${rows.length}`}>
          <table>
            <caption>Bought together: {rows.length}</caption>
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col" data-align="end">
                  Baskets with both
                </th>
                <th scope="col" data-align="end">
                  Baskets with this one
                </th>
                <th scope="col" data-align="end">
                  Share
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.productId}>
                  <td>
                    <Link href={`/catalogue/products/${r.productId}`} className={ROW_LINK}>
                      {r.title}
                    </Link>
                  </td>
                  <td data-align="end">{r.together}</td>
                  <td data-align="end">{r.baskets}</td>
                  <td data-align="end">{r.share}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </Card>
  );
}
