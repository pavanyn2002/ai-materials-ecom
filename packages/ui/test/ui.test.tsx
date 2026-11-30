import { composeStories } from '@storybook/react-vite';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as stories from '../src/components/brand-ui.stories';
import {
  AiDraftNote,
  Button,
  ErrorState,
  Input,
  Select,
  SlaBadge,
  Table,
  ToastProvider,
  useToast,
  type Column,
} from '../src/index';

afterEach(cleanup);

describe('every story renders', () => {
  for (const [name, Story] of Object.entries(composeStories(stories))) {
    it(name, () => {
      const { container } = render(<Story />);
      expect(container.textContent?.length).toBeGreaterThan(0);
    });
  }
});

describe('controls', () => {
  it('a loading button is busy and cannot be clicked twice', () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('fields are labelled and announce their hint and error', () => {
    render(<Input label="GSTIN" hint="15 characters" error="Too short" />);
    const input = screen.getByLabelText('GSTIN');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const described = input.getAttribute('aria-describedby')?.split(' ') ?? [];
    expect(described.map((id) => document.getElementById(id)?.textContent)).toEqual([
      '!Too short',
      '15 characters',
    ]);
  });

  it('a select offers its placeholder first and is valid without an error', () => {
    render(<Select label="Role" placeholder="Choose" options={[{ value: 'ops', label: 'Ops' }]} />);
    const select = screen.getByLabelText('Role') as HTMLSelectElement;
    expect([...select.options].map((o) => o.text)).toEqual(['Choose', 'Ops']);
    expect(select.getAttribute('aria-invalid')).toBeNull();
    expect(select.getAttribute('aria-describedby')).toBeNull();
  });

  it('SLA badges carry a word, not only a colour', () => {
    render(<SlaBadge state="breached" due="2h over" />);
    expect(screen.getByText('Breached')).toBeTruthy();
    expect(screen.getByText('· 2h over')).toBeTruthy();
  });

  it('AI drafts say so in words, with a decorative mark', () => {
    const { container } = render(<AiDraftNote>Check the quantities.</AiDraftNote>);
    expect(container.textContent).toBe('✦Drafted by AI. Check the quantities.');
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toBe('✦');
    cleanup();
    render(<AiDraftNote />);
    expect(screen.getByText('Check it before you use it.', { exact: false })).toBeTruthy();
  });
});

describe('table', () => {
  const columns: Column<{ id: string; name: string }>[] = [
    { key: 'name', header: 'Name', render: (row) => row.name },
  ];

  it('marks the active row and reports clicks', () => {
    const onRowClick = vi.fn();
    render(
      <Table
        caption="People"
        columns={columns}
        rows={[
          { id: 'a', name: 'Asha' },
          { id: 'b', name: 'Bilal' },
        ]}
        getRowId={(row) => row.id}
        activeRowId="b"
        onRowClick={onRowClick}
      />,
    );
    const table = screen.getByRole('table', { name: 'People' });
    // The scrolling wrapper is a named region keyboard users can focus.
    expect(screen.getByRole('region', { name: 'People' }).getAttribute('tabindex')).toBe('0');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    fireEvent.click(screen.getByText('Asha'));
    expect(onRowClick).toHaveBeenCalledWith({ id: 'a', name: 'Asha' });
  });

  it('shows a default empty state and hides rows while loading', () => {
    const { rerender } = render(
      <Table caption="People" columns={columns} rows={[]} getRowId={(r) => r.id} />,
    );
    expect(screen.getByText('Nothing here yet')).toBeTruthy();
    rerender(<Table caption="People" columns={columns} rows={[]} getRowId={(r) => r.id} loading />);
    expect(screen.getByRole('table').getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText('Nothing here yet')).toBeNull();
  });
});

describe('error state and toasts', () => {
  it('an error is announced and offers a retry', () => {
    const onRetry = vi.fn();
    render(<ErrorState onRetry={onRetry} reference="req_1" />);
    expect(screen.getByRole('alert').textContent).toContain('Reference: req_1');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  function Trigger({ tone }: { tone?: 'success' | 'danger' }) {
    const toast = useToast();
    return (
      <Button onClick={() => toast({ title: `Done ${tone}`, tone, durationMs: 1000 })}>Go</Button>
    );
  }

  it('confirmations leave on their own; errors stay until dismissed', () => {
    vi.useFakeTimers();
    try {
      render(
        <ToastProvider>
          <Trigger tone="success" />
          <Trigger tone="danger" />
        </ToastProvider>,
      );
      const [success, danger] = screen.getAllByRole('button', { name: 'Go' });
      fireEvent.click(success as HTMLElement);
      fireEvent.click(danger as HTMLElement);
      expect(within(screen.getByRole('status')).getByText('Done success')).toBeTruthy();
      expect(within(screen.getByRole('alert')).getByText('Done danger')).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(1500);
      });
      expect(screen.queryByText('Done success')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss: Done danger' }));
      expect(screen.queryByText('Done danger')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('useToast outside the provider explains itself', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Trigger />)).toThrow(/inside <ToastProvider>/);
    spy.mockRestore();
  });
});
