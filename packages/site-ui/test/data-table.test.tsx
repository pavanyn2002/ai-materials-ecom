// DataTable (ADR-0025 D5): a semantic table on TanStack Table's core, sorted by the server through
// the URL, rendering on the server with no client code and in a client screen with row clicks.
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataTable, type DataTableColumn } from '../src/index';

afterEach(cleanup);

interface Job {
  id: string;
  title: string;
  amount: string;
}

const jobs: Job[] = [
  { id: 'J-1', title: 'Kitchen retiling', amount: '₹48,500.00' },
  { id: 'J-2', title: 'Terrace waterproofing', amount: '₹12,750.50' },
];

const columns: DataTableColumn<Job>[] = [
  { id: 'title', header: 'Job', cell: (row) => <a href={`/jobs/${row.id}`}>{row.title}</a> },
  { id: 'amount', header: 'Amount', cell: (row) => row.amount, align: 'end', sortable: true },
];

const sortHref = (sort: { id: string; desc: boolean }) =>
  `?sort=${sort.id}&dir=${sort.desc ? 'desc' : 'asc'}`;

describe('DataTable', () => {
  it('renders a captioned table in a focusable scroll region', () => {
    render(<DataTable caption="Jobs" columns={columns} rows={jobs} getRowId={(r) => r.id} />);
    const region = screen.getByRole('region', { name: 'Jobs' });
    expect(region.getAttribute('tabindex')).toBe('0');
    const table = within(region).getByRole('table', { name: 'Jobs' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual(['Job', 'Amount']);
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getByRole('link', { name: 'Kitchen retiling' }).getAttribute('href')).toBe(
      '/jobs/J-1',
    );
    const amount = within(table).getByText('₹12,750.50');
    expect(amount.className).toContain('text-end');
    expect(amount.className).toContain('tabular-nums');
    expect(screen.getByText('Jobs', { selector: 'caption' }).className).toContain('sr-only');
  });

  it('shows the caption when asked', () => {
    render(
      <DataTable caption="Jobs" showCaption columns={columns} rows={jobs} getRowId={(r) => r.id} />,
    );
    expect(screen.getByText('Jobs', { selector: 'caption' }).className).not.toContain('sr-only');
  });

  it('links a sortable header to the list sorted by it, ascending first', () => {
    render(
      <DataTable
        caption="Jobs"
        columns={columns}
        rows={jobs}
        getRowId={(r) => r.id}
        sortHref={sortHref}
      />,
    );
    const [job, amount] = screen.getAllByRole('columnheader');
    expect(job?.hasAttribute('aria-sort')).toBe(false);
    expect(within(job!).queryByRole('link')).toBeNull();
    expect(amount?.getAttribute('aria-sort')).toBe('none');
    expect(within(amount!).getByRole('link', { name: 'Amount' }).getAttribute('href')).toBe(
      '?sort=amount&dir=asc',
    );
  });

  it('marks the sort the server applied and turns it round on the next press', () => {
    const { rerender } = render(
      <DataTable
        caption="Jobs"
        columns={columns}
        rows={jobs}
        getRowId={(r) => r.id}
        sort={{ id: 'amount', desc: false }}
        sortHref={sortHref}
      />,
    );
    const amount = () => screen.getAllByRole('columnheader')[1]!;
    expect(amount().getAttribute('aria-sort')).toBe('ascending');
    expect(within(amount()).getByRole('link').getAttribute('href')).toBe('?sort=amount&dir=desc');
    rerender(
      <DataTable
        caption="Jobs"
        columns={columns}
        rows={jobs}
        getRowId={(r) => r.id}
        sort={{ id: 'amount', desc: true }}
        sortHref={sortHref}
      />,
    );
    expect(amount().getAttribute('aria-sort')).toBe('descending');
    expect(within(amount()).getByRole('link').getAttribute('href')).toBe('?sort=amount&dir=asc');
  });

  it('shows no sort control without a sortHref', () => {
    render(
      <DataTable
        caption="Jobs"
        columns={columns}
        rows={jobs}
        getRowId={(r) => r.id}
        sort={{ id: 'amount', desc: true }}
      />,
    );
    expect(screen.getAllByRole('columnheader')[1]?.hasAttribute('aria-sort')).toBe(false);
    expect(screen.queryByRole('link', { name: 'Amount' })).toBeNull();
  });

  it('shows the empty state across every column', () => {
    render(
      <DataTable
        caption="Jobs"
        columns={columns}
        rows={[]}
        getRowId={(r) => r.id}
        empty="No jobs yet."
      />,
    );
    expect(screen.getByRole('cell', { name: 'No jobs yet.' }).getAttribute('colspan')).toBe('2');
    cleanup();
    render(<DataTable caption="Jobs" columns={columns} rows={[]} getRowId={(r) => r.id} />);
    expect(screen.getByRole('cell', { name: 'Nothing here yet.' })).toBeTruthy();
  });

  it('shows hidden placeholder rows while loading, not the rows', () => {
    render(
      <DataTable caption="Jobs" columns={columns} rows={jobs} getRowId={(r) => r.id} loading />,
    );
    expect(screen.getByRole('table', { hidden: true }).getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText('Kitchen retiling')).toBeNull();
    // Only the header row is exposed; the five placeholders are hidden.
    expect(screen.getAllByRole('row')).toHaveLength(1);
    expect(screen.getAllByRole('row', { hidden: true })).toHaveLength(6);
  });

  it('reports a row click and marks the active row, from a client screen', async () => {
    const onRowClick = vi.fn();
    render(
      <DataTable
        caption="Jobs"
        columns={columns}
        rows={jobs}
        getRowId={(r) => r.id}
        activeRowId="J-2"
        onRowClick={onRowClick}
      />,
    );
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows[1]?.getAttribute('aria-selected')).toBe('true');
    expect(rows[1]?.getAttribute('data-row-id')).toBe('J-2');
    expect(rows[0]?.getAttribute('aria-selected')).toBe('false');
    expect(rows[1]?.getAttribute('aria-current')).toBe('true');
    expect(rows[0]?.hasAttribute('aria-current')).toBe(false);
    await userEvent.click(within(rows[0]!).getByText('₹48,500.00'));
    expect(onRowClick).toHaveBeenCalledWith(jobs[0]);

    // The keyboard reaches and opens a row too.
    rows[1]!.focus();
    await userEvent.keyboard('{Enter}');
    expect(onRowClick).toHaveBeenLastCalledWith(jobs[1]);
    expect(rows[1]?.getAttribute('tabindex')).toBe('0');
  });

  it('renders on the server as HTML, its cells run there', () => {
    const html = renderToStaticMarkup(
      <DataTable
        caption="Jobs"
        columns={columns}
        rows={jobs}
        getRowId={(r) => r.id}
        sort={{ id: 'amount', desc: true }}
        sortHref={sortHref}
      />,
    );
    expect(html).toContain('<table');
    expect(html).toContain('aria-sort="descending"');
    expect(html).toContain('href="/jobs/J-2"');
    expect(html).toContain('data-row-id="J-1"');
  });

  it('is a shared component: no client directive, no React Aria, no hooks', () => {
    const source = readFileSync(join(process.cwd(), 'src/primitives/data-table.tsx'), 'utf8');
    expect(source.startsWith("'use client'")).toBe(false);
    expect(source).not.toContain('react-aria-components');
    expect(source).not.toMatch(/\buse[A-Z]\w*\(/);
  });
});
