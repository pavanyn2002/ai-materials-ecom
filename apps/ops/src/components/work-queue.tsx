'use client';
// The work-queue primitive (plan R0-09): a list with an SLA column, saved views, a preview pane,
// and keyboard control: j/k move, Enter opens the preview. R1 queues reuse it with their columns.
// With `bulk`, rows can be selected (ops-operations.md §4.5): CSV export of the selection or the
// view, and the queue's own bulk actions on the selected rows.
// In the admin's look (TF-UI-30): a list card (a toolbar over
// @brand/site-ui's DataTable) with the preview in a panel beside it on a wide screen.
import { DataTable, cn, type DataTableColumn } from '@brand/site-ui';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { csvFileName, toCsv, type CsvColumn } from '../lib/csv';
import { CHECK_BOX, KBD, ListCard, OPS_CONTROL, TOOLBAR_FIELD, opsCta } from './ds';

/** A queue's column: its header, a cell per row, and its alignment and width. */
export interface QueueColumn<Row> {
  key: string;
  header: string;
  render: (row: Row) => ReactNode;
  /** `end` right-aligns on tabular figures: money, counts and dates. */
  align?: 'start' | 'end';
  width?: string;
}

export interface QueueView<Row> {
  key: string;
  label: string;
  matches: (row: Row) => boolean;
}

export interface QueueBulk<Row> {
  /** The columns of the CSV export. */
  csv: CsvColumn<Row>[];
  /** Bulk actions on the selected rows of the current view, e.g. a form posting their ids. */
  actions?: (selected: Row[]) => ReactNode;
}

export interface WorkQueueProps<Row> {
  title: string;
  columns: QueueColumn<Row>[];
  rows: Row[];
  getRowId: (row: Row) => string;
  views: QueueView<Row>[];
  preview: (row: Row) => ReactNode;
  empty: ReactNode;
  /** Row selection, CSV export and bulk actions; off when left out. */
  bulk?: QueueBulk<Row>;
}

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

const toTableColumn = <Row,>(column: QueueColumn<Row>): DataTableColumn<Row> => ({
  id: column.key,
  header: column.header,
  cell: column.render,
  align: column.align,
  width: column.width,
});

export function WorkQueue<Row>({
  title,
  columns,
  rows,
  getRowId,
  views,
  preview,
  empty,
  bulk,
}: WorkQueueProps<Row>) {
  const viewId = useId();
  const [viewKey, setViewKey] = useState(views[0]?.key ?? '');
  const visible = useMemo(() => {
    const view = views.find((v) => v.key === viewKey);
    return view ? rows.filter(view.matches) : rows;
  }, [rows, views, viewKey]);
  const [activeId, setActiveId] = useState<string | undefined>(undefined);
  const active = visible.find((row) => getRowId(row) === activeId) ?? visible[0];
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  // Only rows in the current view count: a view change never acts on rows out of sight.
  const selected = visible.filter((row) => selectedIds.has(getRowId(row)));
  const allSelected = visible.length > 0 && selected.length === visible.length;
  const toggle = (id: string, on: boolean) =>
    setSelectedIds((ids) => {
      const next = new Set(ids);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const tableColumns: DataTableColumn<Row>[] = [
    ...(bulk
      ? [
          {
            id: 'select',
            header: 'Select',
            width: '4.5rem',
            cell: (row: Row) => (
              <input
                type="checkbox"
                className={CHECK_BOX}
                aria-label={`Select ${getRowId(row)}`}
                checked={selectedIds.has(getRowId(row))}
                onChange={(event) => toggle(getRowId(row), event.target.checked)}
                onClick={(event) => event.stopPropagation()}
              />
            ),
          },
        ]
      : []),
    ...columns.map(toTableColumn),
  ];

  const exportCsv = () => {
    if (!bulk) return;
    const rowsOut = selected.length > 0 ? selected : visible;
    // The byte-order mark makes spreadsheets read the file as UTF-8 (₹, names).
    const url = URL.createObjectURL(
      new Blob([String.fromCharCode(0xfeff), toCsv(bulk.csv, rowsOut)], {
        type: 'text/csv;charset=utf-8',
      }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = csvFileName(title, new Date());
    link.click();
    setTimeout(() => URL.revokeObjectURL(url));
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      const index = active ? visible.indexOf(active) : -1;
      if (event.key === 'j' || event.key === 'k') {
        const next =
          visible[
            event.key === 'j' ? Math.min(index + 1, visible.length - 1) : Math.max(index - 1, 0)
          ];
        if (next) setActiveId(getRowId(next));
        event.preventDefault();
      } else if (event.key === 'Enter' && active && !(event.target instanceof HTMLButtonElement)) {
        previewHeading.current?.focus();
        event.preventDefault();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active, visible, getRowId]);

  const toolbar = (
    <>
      {/* A label of its own (not wrapping the select): its name is "View" alone, as before. */}
      <div className={TOOLBAR_FIELD}>
        <label htmlFor={viewId}>View</label>
        <select
          id={viewId}
          className={OPS_CONTROL}
          value={viewKey}
          onChange={(event) => setViewKey(event.target.value)}
        >
          {views.map((view) => (
            <option key={view.key} value={view.key}>
              {view.label}
            </option>
          ))}
        </select>
      </div>
      <button
        type="button"
        className={opsCta('outline')}
        disabled
        title="Saved views arrive with queues"
      >
        Save view
      </button>
      <p className="ml-auto hidden text-xs text-ink-muted lg:block" aria-hidden="true">
        <span className={KBD}>j</span> <span className={KBD}>k</span> move ·{' '}
        <span className={KBD}>Enter</span> open · <span className={KBD}>/</span> search
      </p>
    </>
  );

  return (
    // Not a `data-ds` root itself: the list card is one, and the preview is legacy-safe, so a
    // queue whose preview is not rebuilt yet still shows it with the browser's defaults.
    <div
      data-slot="work-queue"
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]"
    >
      <ListCard toolbar={toolbar}>
        {bulk && (
          <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-2.5 text-sm [&_form]:contents">
            <label className="inline-flex items-center gap-2 text-ink">
              <input
                type="checkbox"
                className={CHECK_BOX}
                checked={allSelected}
                disabled={visible.length === 0}
                onChange={(event) =>
                  setSelectedIds(
                    event.target.checked ? new Set(visible.map(getRowId)) : new Set<string>(),
                  )
                }
              />
              Select all in this view
            </label>
            <p className="text-ink-muted" role="status">
              {selected.length} selected
            </p>
            <button
              type="button"
              className={opsCta('outline', 'sm')}
              onClick={exportCsv}
              disabled={visible.length === 0}
            >
              {selected.length > 0 ? `Export ${selected.length} as CSV` : 'Export view as CSV'}
            </button>
            {bulk.actions?.(selected)}
          </div>
        )}
        <DataTable
          caption={`${title}: ${visible.length} items`}
          columns={tableColumns}
          rows={visible}
          getRowId={getRowId}
          activeRowId={active ? getRowId(active) : undefined}
          onRowClick={(row) => setActiveId(getRowId(row))}
          empty={empty}
        />
      </ListCard>
      <aside
        aria-label="Selected item"
        data-slot="preview"
        className={cn(
          'flex min-w-0 flex-col gap-4 rounded-container border border-border bg-surface p-5 shadow-xs',
          'xl:sticky xl:top-6',
        )}
      >
        {active ? (
          <>
            <h2
              ref={previewHeading}
              tabIndex={-1}
              className="m-0 rounded-sm text-lg font-semibold text-ink outline-none focus-visible:ring-3 focus-visible:ring-focus-ring"
            >
              Details
            </h2>
            {preview(active)}
          </>
        ) : (
          <div className="flex flex-col gap-1">
            <p className="m-0 text-lg font-semibold text-ink">Nothing selected</p>
            <p className="m-0 text-sm text-ink-muted">Pick an item to see its details.</p>
          </div>
        )}
      </aside>
    </div>
  );
}
