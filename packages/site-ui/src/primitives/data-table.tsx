// DataTable (ADR-0025 D5): the admin's lists and plain tables on TanStack Table's headless
// core, rendering a semantic <table>.
//
// The server/client boundary: this file has no 'use client' and no hooks, so it is a shared
// component. A server page renders it with columns whose cells run on the server, and nothing but
// HTML reaches the browser; its sort and page live in the URL (`sortHref`, `Pagination`) and the
// server reads them. A client screen (Ops' work queues) renders it from its own 'use client'
// module, with its own columns and `onRowClick`. Column renderers never cross the boundary: only
// rows, as plain data, do, from a server page to a client screen whose columns live in the client.
import { createTable, getCoreRowModel, type ColumnDef, type Header } from '@tanstack/table-core';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn, focusRingNative } from './cn';

export interface DataTableSort {
  /** The column's id. */
  id: string;
  desc: boolean;
}

export interface DataTableColumn<Row> {
  id: string;
  header: ReactNode;
  cell: (row: Row) => ReactNode;
  /** `end` right-aligns on tabular figures: money, counts and dates. */
  align?: 'start' | 'end';
  /** A CSS width, e.g. `9rem`. */
  width?: string;
  /** Its header links to the list sorted by it (needs `sortHref`). */
  sortable?: boolean;
}

export interface DataTableProps<Row> {
  /** The table's name: hidden on screen unless `showCaption`, and the scroll region's label. */
  caption: string;
  showCaption?: boolean;
  columns: DataTableColumn<Row>[];
  rows: Row[];
  getRowId: (row: Row) => string;
  /** The sort the server applied, read from the URL. */
  sort?: DataTableSort | undefined;
  /** The URL of the list sorted another way, keeping its other parameters. */
  sortHref?: (sort: DataTableSort) => string;
  loading?: boolean;
  /** Shown in place of the rows when there are none. */
  empty?: ReactNode;
  activeRowId?: string | undefined;
  /** From a client component only: a server component cannot pass a function to the browser. */
  onRowClick?: (row: Row) => void;
  className?: string;
}

const LOADING_ROWS = 5;

interface ColumnMeta {
  align: 'start' | 'end';
  width: string | undefined;
  sortable: boolean;
}

const metaOf = (header: { column: { columnDef: { meta?: unknown } } }): ColumnMeta =>
  header.column.columnDef.meta as ColumnMeta;

/** TanStack's table for one render: no state lives between renders (the URL holds it). */
function buildTable<Row>({
  columns,
  rows,
  getRowId,
  sort,
}: Pick<DataTableProps<Row>, 'columns' | 'rows' | 'getRowId' | 'sort'>) {
  const defs: ColumnDef<Row>[] = columns.map((column) => {
    const meta: ColumnMeta = {
      align: column.align ?? 'start',
      width: column.width,
      sortable: column.sortable ?? false,
    };
    return {
      id: column.id,
      header: () => column.header,
      cell: (context) => column.cell(context.row.original),
      meta,
    };
  });
  const table = createTable<Row>({
    data: rows,
    columns: defs,
    getRowId: (row) => getRowId(row),
    getCoreRowModel: getCoreRowModel(),
    // The server sorts (and pages) the rows; the table only shows which sort is on.
    manualSorting: true,
    manualPagination: true,
    state: {},
    onStateChange: () => undefined,
    renderFallbackValue: null,
  });
  table.setOptions((previous) => ({
    ...previous,
    state: { ...table.initialState, sorting: sort ? [sort] : [] },
  }));
  return table;
}

function render<Context>(content: unknown, context: Context): ReactNode {
  return typeof content === 'function'
    ? (content as (c: Context) => ReactNode)(context)
    : (content as ReactNode);
}

const ARIA_SORT = { asc: 'ascending', desc: 'descending' } as const;

function HeaderCell<Row>({
  header,
  sortHref,
}: {
  header: Header<Row, unknown>;
  sortHref: DataTableProps<Row>['sortHref'];
}) {
  const meta = metaOf(header);
  const content = render(header.column.columnDef.header, header.getContext());
  const sorted = header.column.getIsSorted();
  const canSort = meta.sortable && sortHref !== undefined;
  const SortIcon = sorted === 'asc' ? ArrowUp : sorted === 'desc' ? ArrowDown : ArrowUpDown;
  return (
    <th
      scope="col"
      colSpan={header.colSpan > 1 ? header.colSpan : undefined}
      aria-sort={canSort ? (sorted ? ARIA_SORT[sorted] : 'none') : undefined}
      style={meta.width ? { width: meta.width } : undefined}
      className={cn(
        'border-border text-ink-muted border-b px-3 py-2 text-xs font-semibold tracking-wide uppercase',
        meta.align === 'end' ? 'text-end' : 'text-start',
      )}
    >
      {canSort ? (
        <a
          // Ascending first; a second press turns it round.
          href={sortHref({ id: header.column.id, desc: sorted === 'asc' })}
          className={cn(
            'hover:text-ink rounded-control inline-flex items-center gap-1',
            meta.align === 'end' && 'flex-row-reverse',
            sorted && 'text-ink',
            focusRingNative,
          )}
        >
          {content}
          <SortIcon aria-hidden className="size-3.5 shrink-0" />
        </a>
      ) : (
        content
      )}
    </th>
  );
}

export function DataTable<Row>({
  caption,
  showCaption = false,
  columns,
  rows,
  getRowId,
  sort,
  sortHref,
  loading = false,
  empty,
  activeRowId,
  onRowClick,
  className,
}: DataTableProps<Row>) {
  const table = buildTable({ columns, rows, getRowId, sort });
  const leafColumns = table.getVisibleLeafColumns();
  const bodyRows = table.getRowModel().rows;
  return (
    <div
      data-ds
      // A table wider than its frame scrolls sideways, so keyboard users can focus the frame
      // (WCAG 2.1.1, axe's scrollable-region-focusable).
      role="region"
      aria-label={caption}
      tabIndex={0}
      className={cn(
        'rounded-container relative w-full overflow-x-auto',
        focusRingNative,
        className,
      )}
    >
      <table className="text-ink w-full border-collapse text-sm" aria-busy={loading || undefined}>
        <caption className={showCaption ? 'text-ink mb-2 text-start font-semibold' : 'sr-only'}>
          {caption}
        </caption>
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => (
                <HeaderCell key={header.id} header={header} sortHref={sortHref} />
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {loading
            ? Array.from({ length: LOADING_ROWS }, (_, i) => (
                <tr key={`loading-${i}`} aria-hidden="true">
                  {leafColumns.map((column) => (
                    <td key={column.id} className="border-border border-b px-3 py-3">
                      <span className="ds-skeleton rounded-control bg-surface-sunken block h-3.5" />
                    </td>
                  ))}
                </tr>
              ))
            : null}
          {!loading && bodyRows.length === 0 ? (
            <tr>
              <td colSpan={leafColumns.length} className="text-ink-muted px-3 py-8 text-center">
                {empty ?? 'Nothing here yet.'}
              </td>
            </tr>
          ) : null}
          {!loading
            ? bodyRows.map((row) => {
                const active = row.id === activeRowId;
                return (
                  <tr
                    key={row.id}
                    data-row-id={row.id}
                    data-active={active || undefined}
                    // A row the screen opens on click is selected, as in a list box (the work
                    // queue's preview follows it), and current too, which a table's reader
                    // announces; a row only marked is the current one.
                    aria-current={active ? 'true' : undefined}
                    aria-selected={onRowClick && activeRowId !== undefined ? active : undefined}
                    onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                    // A clickable row is reachable and opened from the keyboard too (WCAG 2.1.1).
                    tabIndex={onRowClick ? 0 : undefined}
                    onKeyDown={
                      onRowClick
                        ? (event) => {
                            if (event.target !== event.currentTarget) return;
                            if (event.key !== 'Enter' && event.key !== ' ') return;
                            event.preventDefault();
                            onRowClick(row.original);
                          }
                        : undefined
                    }
                    className={cn(
                      'border-border hover:bg-surface-sunken border-b last:border-b-0',
                      onRowClick && `cursor-pointer ${focusRingNative}`,
                      active && 'bg-surface-sunken shadow-[inset_3px_0_0_var(--ds-brand)]',
                    )}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td
                        key={cell.id}
                        className={cn(
                          'px-3 py-2.5 align-middle',
                          metaOf(cell).align === 'end' && 'text-end tabular-nums',
                        )}
                      >
                        {render(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                );
              })
            : null}
        </tbody>
      </table>
    </div>
  );
}
