// Every component in every designed state (R0-01 Verify: "Storybook renders every state").
// The same stories run as tests through composeStories, so a broken state fails CI.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Card, EmptyState, ErrorState, Skeleton, Table, type Column } from './layout';
import { AiDraftNote, Badge, Button, Input, Select, SlaBadge } from './primitives';
import { ToastProvider, useToast } from './toast';

const meta: Meta = {
  title: 'Brand UI',
  decorators: [
    (Story) => (
      <div className="ui-root" style={{ padding: '1.5rem', maxWidth: 880 }}>
        <Story />
      </div>
    ),
  ],
};
export default meta;
type Story = StoryObj;

const row = { display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' } as const;

export const Buttons: Story = {
  render: () => (
    <div style={row}>
      <Button>Assign role</Button>
      <Button variant="secondary">Cancel</Button>
      <Button variant="ghost">View audit</Button>
      <Button variant="danger">Revoke sessions</Button>
      <Button size="sm">Small</Button>
      <Button loading>Saving</Button>
      <Button disabled>Disabled</Button>
    </div>
  ),
};

export const Fields: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: '1rem', maxWidth: 360 }}>
      <Input label="Work email" placeholder="name@brand.in" hint="Staff sign in with Google." />
      <Input label="GSTIN" defaultValue="29ABCDE1234F" error="A GSTIN has 15 characters." />
      <Input label="Read only" defaultValue="usr_01M4T0000" disabled />
      <Select
        label="Role"
        placeholder="Choose a role"
        options={[
          { value: 'support', label: 'Support' },
          { value: 'finance', label: 'Finance' },
        ]}
      />
      <Select label="Role" error="Choose a role." options={[{ value: 'ops', label: 'Ops' }]} />
    </div>
  ),
};

export const Badges: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: '0.75rem' }}>
      <div style={row}>
        <Badge>Draft</Badge>
        <Badge tone="info">Invited</Badge>
        <Badge tone="success">Active</Badge>
        <Badge tone="warning">Pending KYC</Badge>
        <Badge tone="danger">Suspended</Badge>
      </div>
      <div style={row}>
        <SlaBadge state="on_track" due="4h left" />
        <SlaBadge state="at_risk" due="35m left" />
        <SlaBadge state="breached" due="2h over" />
      </div>
    </div>
  ),
};

export const AiDrafts: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: '0.75rem', maxWidth: '32rem' }}>
      <AiDraftNote />
      <AiDraftNote>Check the quantities and rates before you send the quote.</AiDraftNote>
    </div>
  ),
};

interface Item {
  id: string;
  subject: string;
  owner: string;
  amount: string;
}

const items: Item[] = [
  {
    id: 'q1',
    subject: 'Payout failed for Sharma Interiors',
    owner: 'Finance',
    amount: '₹1,05,600.00',
  },
  { id: 'q2', subject: 'Amount mismatch on order ord_7', owner: 'Finance', amount: '₹1,000.00' },
  { id: 'q3', subject: 'Dispute on milestone 2', owner: 'Support', amount: '₹42,000.00' },
];

const columns: Column<Item>[] = [
  { key: 'subject', header: 'Subject', render: (item) => item.subject },
  { key: 'owner', header: 'Team', render: (item) => <Badge>{item.owner}</Badge>, width: '8rem' },
  { key: 'amount', header: 'Amount', render: (item) => item.amount, align: 'end', width: '9rem' },
];

function InteractiveTable() {
  const [active, setActive] = useState<string>('q2');
  return (
    <Table
      caption="Finance queue"
      columns={columns}
      rows={items}
      getRowId={(item) => item.id}
      activeRowId={active}
      onRowClick={(item) => setActive(item.id)}
    />
  );
}

export const Tables: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: '1.5rem' }}>
      <Card title="Finance queue" description="Oldest first" flush>
        <InteractiveTable />
      </Card>
      <Card title="Loading" flush>
        <Table caption="Loading" columns={columns} rows={[]} getRowId={(i) => i.id} loading />
      </Card>
      <Card title="Empty" flush>
        <Table
          caption="Empty"
          columns={columns}
          rows={[]}
          getRowId={(i) => i.id}
          empty={<EmptyState title="Queue clear" body="New items appear here as they arrive." />}
        />
      </Card>
    </div>
  ),
};

export const Cards: Story = {
  render: () => (
    <Card
      title="Brand configuration"
      description="Read from brand.config.ts at build."
      actions={
        <Button variant="secondary" size="sm">
          Copy
        </Button>
      }
    >
      <Skeleton lines={3} />
    </Card>
  ),
};

export const States: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: '1fr 1fr' }}>
      <Card>
        <EmptyState
          title="No staff yet"
          body="Invite someone with a company Google account."
          action={<Button>Invite staff</Button>}
        />
      </Card>
      <Card>
        <ErrorState onRetry={() => undefined} reference="req_01M4T000" />
      </Card>
    </div>
  ),
};

function ToastButtons() {
  const toast = useToast();
  return (
    <div style={row}>
      <Button onClick={() => toast({ title: 'Role assigned', tone: 'success' })}>Success</Button>
      <Button
        variant="secondary"
        onClick={() => toast({ title: 'Saved as draft', body: 'Publish when ready.' })}
      >
        Info
      </Button>
      <Button
        variant="danger"
        onClick={() => toast({ title: 'Could not save', body: 'Try again.', tone: 'danger' })}
      >
        Error
      </Button>
    </div>
  );
}

export const Toasts: Story = {
  render: () => (
    <ToastProvider>
      <ToastButtons />
    </ToastProvider>
  ),
};
