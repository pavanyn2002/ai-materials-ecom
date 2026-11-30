// The marketplace's exceptions board (marketplace-operations.md §4.1): a count per kind, then a
// section per kind with orders in it, in §4.1's order, each oldest first. An order in several
// kinds shows in each, naming the others.
// In the admin's look (TF-UI-40): the counts as badges that jump to their kind, each kind a
// white card with its table flush to the edges.
import Link from 'next/link';
import { CODE, HINT, ROW_LINK, SUB_TITLE, cn } from '../../../components/ds';
import { Badge, Card, EmptyState, TableScroll } from '../../../components/kit';
import type { ExceptionSection } from '../../../lib/marketplace';

/** A badge that jumps to its kind's section. */
// i18n-ignore: class names
const JUMP =
  'focus-visible:ring-focus-ring rounded-full no-underline outline-none hover:opacity-80 focus-visible:ring-3';

function SectionTable({ section }: { section: ExceptionSection }) {
  return (
    <TableScroll label={`${section.label}: ${section.rows.length}`}>
      <table>
        <caption>
          {section.label}: {section.rows.length}
        </caption>
        <thead>
          <tr>
            <th scope="col">Order</th>
            <th scope="col">Seller</th>
            <th scope="col">State</th>
            <th scope="col">Due</th>
            <th scope="col" data-align="end">
              Amount
            </th>
            <th scope="col">Carrier’s note</th>
            <th scope="col" data-align="end">
              Since
            </th>
          </tr>
        </thead>
        <tbody>
          {section.rows.map((row) => (
            <tr key={row.id}>
              <td>
                <Link href={`/marketplace/orders/${row.orderId}`} className={ROW_LINK}>
                  <code className={CODE}>{row.orderId}</code>
                </Link>
                {row.alsoIn.length > 0 && (
                  <p className={cn(HINT, 'mt-1')}>Also: {row.alsoIn.join(', ')}</p>
                )}
              </td>
              <td>{row.seller}</td>
              <td>
                <Badge tone={row.tone}>{row.statusLabel}</Badge>
              </td>
              <td className="whitespace-nowrap">{row.due}</td>
              <td data-align="end">{row.amount}</td>
              <td>{row.note ?? '—'}</td>
              <td data-align="end">
                <span title={row.since}>{row.age}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

export function ExceptionBoard({ sections }: { sections: ExceptionSection[] }) {
  const open = sections.filter((s) => s.rows.length > 0);
  return (
    <>
      <ul className="flex flex-wrap gap-2" aria-label="Exceptions by kind">
        {sections.map((s) => (
          <li key={s.kind}>
            {s.rows.length > 0 ? (
              <a href={`#kind-${s.kind}`} className={JUMP}>
                <Badge tone={s.tone}>
                  {s.label}: {s.rows.length}
                </Badge>
              </a>
            ) : (
              <Badge>{s.label}: 0</Badge>
            )}
          </li>
        ))}
      </ul>
      {open.length === 0 ? (
        <Card>
          <EmptyState
            title="No exceptions"
            body="Orders that need a person (acceptance due, late, failed or returned deliveries, missing proofs, damage, stuck returns) appear here, oldest first."
          />
        </Card>
      ) : (
        open.map((s) => (
          <section
            key={s.kind}
            id={`kind-${s.kind}`}
            aria-labelledby={`kind-${s.kind}-title`}
            className="flex min-w-0 scroll-mt-6 flex-col overflow-hidden rounded-container border border-border bg-surface shadow-xs"
          >
            <div className="flex flex-col gap-1 border-b border-border px-5 py-4">
              <h3 id={`kind-${s.kind}-title`} className={SUB_TITLE}>
                {s.label} ({s.rows.length})
              </h3>
              <p className={HINT}>{s.hint}</p>
            </div>
            <SectionTable section={s} />
          </section>
        ))
      )}
    </>
  );
}
