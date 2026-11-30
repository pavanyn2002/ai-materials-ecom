// Dates send ISO values to the form, money is paise end to end, pages are links (ADR-0025 D5).
import { composeStories } from '@storybook/react-vite';
import { parseDate, parseTime } from '@internationalized/date';
import { Money as Amount } from '@platform/kernel';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from 'react-aria-components';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as stories from '../src/primitives/values.stories';
import {
  Carousel,
  DatePicker,
  DateRangePicker,
  Money,
  MoneyField,
  Pagination,
  pageWindow,
  paiseToRupees,
  rupeesToPaise,
  TimePicker,
} from '../src/index';

afterEach(cleanup);

const inIndia = (ui: ReactNode) => render(<I18nProvider locale="en-IN">{ui}</I18nProvider>);
const formValues = (form: HTMLFormElement) => Object.fromEntries(new FormData(form).entries());

describe('the stories', () => {
  for (const [name, Story] of Object.entries(composeStories(stories))) {
    it(`renders ${name}`, () => {
      const { container } = render(<Story />);
      expect(container.firstElementChild).not.toBeNull();
    });
  }
});

describe('dates', () => {
  it('send ISO dates and times under their names', () => {
    inIndia(
      <form data-testid="form">
        <DatePicker label="Date" name="date" defaultValue={parseDate('2026-11-12')} />
        <DateRangePicker
          label="Period"
          startName="from"
          endName="to"
          defaultValue={{ start: parseDate('2026-10-01'), end: parseDate('2026-10-31') }}
        />
        <TimePicker label="Arrival" name="time" defaultValue={parseTime('10:30')} />
      </form>,
    );
    expect(formValues(screen.getByTestId('form') as HTMLFormElement)).toMatchObject({
      date: '2026-11-12',
      from: '2026-10-01',
      to: '2026-10-31',
      time: '10:30:00',
    });
  });

  it('open a calendar and pick a day', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    inIndia(<DatePicker label="Date" defaultValue={parseDate('2026-11-12')} onChange={onChange} />);
    const group = screen.getByRole('group', { name: 'Date' });
    await user.click(within(group).getAllByRole('button').at(-1)!);
    const grid = await screen.findByRole('grid');
    await user.click(within(grid).getByText('20'));
    expect(onChange).toHaveBeenLastCalledWith(parseDate('2026-11-20'));
  });

  it('step a segment with the arrow keys', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    inIndia(<TimePicker label="Arrival" defaultValue={parseTime('10:30')} onChange={onChange} />);
    const hour = screen.getAllByRole('spinbutton')[0]!;
    await user.click(hour);
    await user.keyboard('{ArrowUp}');
    expect(onChange).toHaveBeenLastCalledWith(parseTime('11:30'));
  });
});

describe('money', () => {
  it('converts rupees to paise through a two-decimal string, and back', () => {
    expect(rupeesToPaise(1234.5)).toBe(123450n);
    expect(rupeesToPaise(0.1 + 0.2)).toBe(30n);
    expect(rupeesToPaise(Number.NaN)).toBeNull();
    expect(paiseToRupees(123450n)).toBe(1234.5);
    expect(Number.isNaN(paiseToRupees(null))).toBe(true);
  });

  it('MoneyField sends paise under its name as one types rupees', async () => {
    const user = userEvent.setup();
    const onChangePaise = vi.fn();
    inIndia(
      <form data-testid="form">
        <MoneyField label="Total" name="totalPaise" onChangePaise={onChangePaise} />
      </form>,
    );
    const form = screen.getByTestId('form') as HTMLFormElement;
    expect(formValues(form).totalPaise).toBe('');
    const input = screen.getByRole('textbox', { name: 'Total' });
    await user.type(input, '1234.56');
    await user.tab();
    expect(onChangePaise).toHaveBeenLastCalledWith(123456n);
    expect(formValues(form).totalPaise).toBe('123456');
  });

  it('MoneyField follows a controlled amount and shows steppers', () => {
    inIndia(<MoneyField label="Tip" name="tip" valuePaise={5000n} showSteppers />);
    expect((screen.getByRole('textbox', { name: 'Tip' }) as HTMLInputElement).value).toContain(
      '50',
    );
    expect(screen.getAllByRole('button')).toHaveLength(2);
  });

  it('Money prints the exact or the compact amount, with paise as its value', () => {
    const exact = renderToStaticMarkup(<Money amount={Amount.ofPaise(12345678n)} />);
    expect(exact).toContain('value="12345678"');
    expect(exact).toContain('₹1,23,456.78');
    const compact = renderToStaticMarkup(<Money amount={Amount.ofPaise(1234567800n)} compact />);
    expect(compact).toContain('title="₹1,23,45,678.00"');
    expect(compact).toContain('₹1.23 Cr');
    expect(renderToStaticMarkup(<Money amount={Amount.ofPaise(-100n)} />)).toContain(
      'text-danger-fg',
    );
  });
});

describe('pagination', () => {
  it('shows the first, the last and the neighbours, with gaps', () => {
    expect(pageWindow(6, 12)).toEqual([1, 'gap', 5, 6, 7, 'gap', 12]);
    expect(pageWindow(1, 3)).toEqual([1, 2, 3]);
    expect(pageWindow(2, 4)).toEqual([1, 2, 3, 4]);
  });

  it('links each page, marks the current one, and hides itself for one page', () => {
    render(<Pagination page={2} totalPages={3} hrefFor={(p) => `?page=${p}`} />);
    const nav = screen.getByRole('navigation', { name: 'Pages' });
    expect(within(nav).getByRole('link', { name: 'Page 2' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'Previous page' }).getAttribute('href')).toBe(
      '?page=1',
    );
    expect(within(nav).getByRole('link', { name: 'Next page' }).getAttribute('href')).toBe(
      '?page=3',
    );
    cleanup();
    const { container } = render(<Pagination page={1} totalPages={1} hrefFor={() => '?'} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('carousel', () => {
  it('is a labelled carousel of labelled slides that never moves by itself', () => {
    render(
      <Carousel label="Recent projects">
        <p>One</p>
        <p>Two</p>
        <p>Three</p>
      </Carousel>,
    );
    const region = screen.getByRole('region', { name: 'Recent projects' });
    expect(region.getAttribute('aria-roledescription')).toBe('carousel');
    const slides = within(region).getAllByRole('group');
    expect(slides.map((s) => s.getAttribute('aria-label'))).toEqual(['1 of 3', '2 of 3', '3 of 3']);
    expect(
      within(region).getByRole('button', { name: 'Previous slide' }).hasAttribute('disabled'),
    ).toBe(true);
    expect(within(region).getByRole('button', { name: 'Next slide' })).toBeTruthy();
  });

  it('shows no buttons for a single slide', () => {
    render(
      <Carousel label="One project">
        <p>Only</p>
      </Carousel>,
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
});
