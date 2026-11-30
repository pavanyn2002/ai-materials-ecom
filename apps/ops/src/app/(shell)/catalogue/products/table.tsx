// The products list's table: each product with its brand, SKUs, state, problems and quality score,
// linking to its page.
// In the admin's look (TF-UI-40): the admin's table inside the products' list card.
import Link from 'next/link';
import { CODE, HINT, ROW_LINK } from '../../../../components/ds';
import { Badge, EmptyState, TableScroll } from '../../../../components/kit';
import type { ProductRow } from '../../../../lib/catalogue';

export function ProductTable({ rows, filtered }: { rows: ProductRow[]; filtered: boolean }) {
  if (rows.length === 0) {
    return (
      <EmptyState
        title="No products here"
        body={
          filtered
            ? 'Nothing matches: try part of a title, brand or slug, an exact SKU, or another state.'
            : 'Products appear here when Ops import them or accept a seller’s proposal.'
        }
      />
    );
  }
  return (
    <TableScroll label={`Products: ${rows.length}`}>
      <table>
        <caption>Products: {rows.length}</caption>
        <thead>
          <tr>
            <th scope="col">Product</th>
            <th scope="col">SKUs</th>
            <th scope="col">Category</th>
            <th scope="col">State</th>
            <th scope="col">Problems</th>
            <th scope="col" data-align="end">
              Quality
            </th>
            <th scope="col" data-align="end">
              Changed (IST)
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id}>
              <td>
                <Link href={`/catalogue/products/${p.id}`} className={ROW_LINK}>
                  {p.title}
                </Link>
                <span className={`block ${HINT}`}>{p.brand}</span>
              </td>
              <td>
                <code className={CODE}>{p.skus}</code>
              </td>
              <td>{p.category}</td>
              <td>
                <Badge tone={p.tone}>{p.statusLabel}</Badge>
              </td>
              <td>{p.hasProblems ? <Badge tone="danger">{p.problems}</Badge> : p.problems}</td>
              <td data-align="end">
                <Badge tone={p.qualityTone}>{p.quality}/100</Badge>
              </td>
              <td data-align="end">{p.updated}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
