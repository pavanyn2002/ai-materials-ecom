// Dates, money and pages in their designed states (ADR-0025 D7), run as tests too.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { parseDate, parseTime } from '@internationalized/date';
import { Money as Amount } from '@platform/kernel';
import { I18nProvider } from 'react-aria-components';
import { Carousel } from './carousel';
import { DataTable, type DataTableColumn } from './data-table';
import { Badge, Card, CardDescription, CardTitle } from './layout';
import { DatePicker, DateRangePicker, TimePicker } from './dates';
import { Money } from './money';
import { MoneyField } from './money-field';
import { Pagination } from './pagination';
import { RichTextEditor } from './rich-text-editor';

const meta: Meta = {
  title: 'Site UI/Values',
  decorators: [
    (Story) => (
      <I18nProvider locale="en-IN">
        <Story />
      </I18nProvider>
    ),
  ],
};
export default meta;
type Story = StoryObj;

export const Dates: Story = {
  render: () => (
    <form className="grid max-w-sm gap-4">
      <DatePicker label="Inspection date" name="date" defaultValue={parseDate('2026-11-12')} />
      <DateRangePicker
        label="Statement period"
        startName="from"
        endName="to"
        defaultValue={{ start: parseDate('2026-10-01'), end: parseDate('2026-10-31') }}
      />
      <TimePicker label="Arrival" name="time" defaultValue={parseTime('10:30')} />
      <DatePicker label="Due by" isInvalid errorMessage="Choose a date after today." />
    </form>
  ),
};

export const Amounts: Story = {
  render: () => (
    <div className="grid max-w-sm gap-4">
      <MoneyField label="Quote total" name="totalPaise" defaultValuePaise={12345678n} />
      <MoneyField label="Tip" name="tipPaise" showSteppers description="Optional." />
      <p className="flex gap-4 text-sm">
        <Money amount={Amount.ofPaise(12345678n)} />
        <Money amount={Amount.ofPaise(1234567800n)} compact />
        <Money amount={Amount.ofPaise(-50000n)} />
      </p>
    </div>
  ),
};

export const Pages: Story = {
  render: () => <Pagination page={6} totalPages={12} hrefFor={(page) => `?page=${page}`} />,
};

export const Slides: Story = {
  render: () => (
    <Carousel label="Recent projects" perView={2} className="max-w-2xl">
      {['Kitchen retiling', 'Bathroom waterproofing', 'Living room painting'].map((title) => (
        <Card key={title}>
          <CardTitle>{title}</CardTitle>
          <CardDescription>Bengaluru</CardDescription>
        </Card>
      ))}
    </Carousel>
  ),
};

interface Payout {
  id: string;
  vendor: string;
  state: 'Paid' | 'Held';
  amountPaise: bigint;
}

const payouts: Payout[] = [
  { id: 'PO-1042', vendor: 'Sri Ganesh Tiles', state: 'Paid', amountPaise: 4850000n },
  { id: 'PO-1043', vendor: 'Kaveri Waterproofing', state: 'Held', amountPaise: 1275050n },
  { id: 'PO-1044', vendor: 'Nandi Painters', state: 'Paid', amountPaise: 920000n },
];

const payoutColumns: DataTableColumn<Payout>[] = [
  { id: 'id', header: 'Payout', cell: (row) => <code>{row.id}</code>, sortable: true },
  { id: 'vendor', header: 'Vendor', cell: (row) => row.vendor, sortable: true },
  {
    id: 'state',
    header: 'State',
    cell: (row) => <Badge tone={row.state === 'Paid' ? 'success' : 'warning'}>{row.state}</Badge>,
  },
  {
    id: 'amount',
    header: 'Amount',
    align: 'end',
    width: '9rem',
    sortable: true,
    cell: (row) => <Money amount={Amount.ofPaise(row.amountPaise)} />,
  },
];

export const Table: Story = {
  render: () => (
    <div className="grid max-w-3xl gap-6">
      <DataTable
        caption="Payouts"
        showCaption
        columns={payoutColumns}
        rows={payouts}
        getRowId={(row) => row.id}
        sort={{ id: 'amount', desc: true }}
        sortHref={(sort) => `?sort=${sort.id}&dir=${sort.desc ? 'desc' : 'asc'}`}
        activeRowId="PO-1043"
      />
      <DataTable
        caption="Held payouts"
        columns={payoutColumns}
        rows={[]}
        getRowId={(row) => row.id}
        empty="No payouts are held."
      />
    </div>
  ),
};

/** A stored note: a paragraph with bold and italic words, and a numbered list. */
const storedNote = JSON.stringify({
  root: {
    type: 'root',
    version: 1,
    direction: null,
    format: '',
    indent: 0,
    children: [
      {
        type: 'paragraph',
        version: 1,
        direction: null,
        format: '',
        indent: 0,
        textFormat: 0,
        textStyle: '',
        children: [
          {
            type: 'text',
            version: 1,
            text: 'Retile the ',
            format: 0,
            style: '',
            mode: 'normal',
            detail: 0,
          },
          {
            type: 'text',
            version: 1,
            text: 'kitchen floor',
            format: 1,
            style: '',
            mode: 'normal',
            detail: 0,
          },
          {
            type: 'text',
            version: 1,
            text: ' before ',
            format: 0,
            style: '',
            mode: 'normal',
            detail: 0,
          },
          {
            type: 'text',
            version: 1,
            text: 'Diwali',
            format: 2,
            style: '',
            mode: 'normal',
            detail: 0,
          },
        ],
      },
      {
        type: 'list',
        version: 1,
        direction: null,
        format: '',
        indent: 0,
        listType: 'number',
        start: 1,
        tag: 'ol',
        children: ['Remove the old tiles', 'Level the screed'].map((text, index) => ({
          type: 'listitem',
          version: 1,
          direction: null,
          format: '',
          indent: 0,
          value: index + 1,
          children: [
            { type: 'text', version: 1, text, format: 0, style: '', mode: 'normal', detail: 0 },
          ],
        })),
      },
    ],
  },
});

export const RichText: Story = {
  render: () => (
    <form className="grid max-w-xl gap-6">
      <RichTextEditor
        label="Scope of work"
        name="scope"
        defaultValue={storedNote}
        description="Lists, bold, italic and underline."
      />
      <RichTextEditor
        label="Work item description"
        name="description"
        lists={false}
        formatting="bold"
        placeholder="What is to be done"
        errorMessage="Describe the work."
      />
    </form>
  ),
};
