'use client';
// Containers and designed states: cards, tables, empty, error and loading.
import { useId, type CSSProperties, type ReactNode } from 'react';
import { Button, cx } from './primitives';

export interface CardProps {
  title?: string;
  description?: string;
  actions?: ReactNode;
  /** Removes body padding, for tables that run edge to edge. */
  flush?: boolean;
  children: ReactNode;
  className?: string;
}

export function Card({ title, description, actions, flush, children, className }: CardProps) {
  const titleId = useId();
  return (
    <section
      className={cx('ui-card', flush && 'ui-card--flush', className)}
      aria-labelledby={title ? titleId : undefined}
    >
      {(title || actions) && (
        <header className="ui-card__header">
          <div>
            {title && (
              <h2 className="ui-card__title" id={titleId}>
                {title}
              </h2>
            )}
            {description && <p className="ui-card__description">{description}</p>}
          </div>
          {actions}
        </header>
      )}
      <div className="ui-card__body">{children}</div>
    </section>
  );
}

export interface Column<Row> {
  key: string;
  header: string;
  render: (row: Row) => ReactNode;
  /** `end` right-aligns on tabular figures: use it for money, counts and dates. */
  align?: 'start' | 'end';
  width?: string;
}

export interface TableProps<Row> {
  /** Read by screen readers; hidden on screen. */
  caption: string;
  columns: Column<Row>[];
  rows: Row[];
  getRowId: (row: Row) => string;
  loading?: boolean;
  /** Shown instead of rows when there are none. */
  empty?: ReactNode;
  activeRowId?: string | undefined;
  onRowClick?: (row: Row) => void;
}

const LOADING_ROWS = 5;

/**
 * A table's scrolling wrapper. A table wider than its card scrolls sideways, so keyboard users
 * reach it by focusing the region (WCAG 2.1.1, axe's scrollable-region-focusable); `label` names
 * it, usually as the table's caption does.
 */
export function TableScroll({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={className ? `ui-table-wrap ${className}` : 'ui-table-wrap'}
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      {children}
    </div>
  );
}

export function Table<Row>({
  caption,
  columns,
  rows,
  getRowId,
  loading = false,
  empty,
  activeRowId,
  onRowClick,
}: TableProps<Row>) {
  return (
    <TableScroll label={caption}>
      <table className="ui-table" aria-busy={loading || undefined}>
        <caption className="ui-visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                data-align={column.align ?? 'start'}
                style={column.width ? { width: column.width } : undefined}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading &&
            Array.from({ length: LOADING_ROWS }, (_, i) => (
              <tr key={`loading-${i}`} aria-hidden="true">
                {columns.map((column) => (
                  <td key={column.key}>
                    <Skeleton height="0.875rem" width={column.align === 'end' ? '4rem' : '70%'} />
                  </td>
                ))}
              </tr>
            ))}
          {!loading && rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="ui-table__empty">
                {empty ?? <EmptyState title="Nothing here yet" />}
              </td>
            </tr>
          )}
          {!loading &&
            rows.map((row) => {
              const id = getRowId(row);
              return (
                <tr
                  key={id}
                  className={cx('ui-table__row', onRowClick && 'ui-table__row--clickable')}
                  data-active={id === activeRowId || undefined}
                  aria-selected={activeRowId === undefined ? undefined : id === activeRowId}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                >
                  {columns.map((column) => (
                    <td key={column.key} data-align={column.align ?? 'start'}>
                      {column.render(row)}
                    </td>
                  ))}
                </tr>
              );
            })}
        </tbody>
      </table>
    </TableScroll>
  );
}

export interface StateProps {
  title: string;
  body?: ReactNode;
  action?: ReactNode;
  /** A short glyph or icon; defaults to a quiet mark. */
  mark?: ReactNode;
}

export function EmptyState({ title, body, action, mark = '◇' }: StateProps) {
  return (
    <div className="ui-state">
      <div className="ui-state__mark" aria-hidden="true">
        {mark}
      </div>
      <p className="ui-state__title">{title}</p>
      {body && <p className="ui-state__body">{body}</p>}
      {action && <div className="ui-state__action">{action}</div>}
    </div>
  );
}

export interface ErrorStateProps {
  title?: string;
  body?: ReactNode;
  /** Shows a retry button; the label defaults to "Try again". */
  onRetry?: () => void;
  retryLabel?: string;
  /** A reference people can quote to support, e.g. the request id. */
  reference?: string;
}

export function ErrorState({
  title = 'Something went wrong',
  body = 'This did not load. Your work is safe; try again in a moment.',
  onRetry,
  retryLabel = 'Try again',
  reference,
}: ErrorStateProps) {
  return (
    <div className="ui-state ui-state--error" role="alert">
      <div className="ui-state__mark" aria-hidden="true">
        !
      </div>
      <p className="ui-state__title">{title}</p>
      <p className="ui-state__body">{body}</p>
      {reference && <p className="ui-state__body">Reference: {reference}</p>}
      {onRetry && (
        <div className="ui-state__action">
          <Button variant="secondary" onClick={onRetry}>
            {retryLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

export interface SkeletonProps {
  width?: CSSProperties['width'];
  height?: CSSProperties['height'];
  /** Renders a block of text lines; the last one is shorter, like a paragraph. */
  lines?: number;
}

export function Skeleton({ width = '100%', height = '1rem', lines }: SkeletonProps) {
  if (lines) {
    return (
      <span className="ui-skeleton-lines" aria-hidden="true">
        {Array.from({ length: lines }, (_, i) => (
          <span
            key={i}
            className="ui-skeleton"
            style={{ width: i === lines - 1 ? '60%' : '100%', height }}
          />
        ))}
      </span>
    );
  }
  return <span className="ui-skeleton" aria-hidden="true" style={{ width, height }} />;
}
