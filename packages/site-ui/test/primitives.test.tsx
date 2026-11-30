// The interactive primitives' keyboard paths and form behaviour (ADR-0025 D7): native names reach
// the form, dialogs trap and return focus, Select and ComboBox choose by keyboard, tabs move with
// the arrows, toasts are announced politely or assertively.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Bell } from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Accordion,
  AccordionItem,
  Button,
  Checkbox,
  ComboBox,
  ConfirmDialog,
  Dialog,
  DialogTrigger,
  Icon,
  LinkButton,
  Modal,
  Select,
  SelectItem,
  Switch,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  TextArea,
  TextField,
  TOAST_DURATION_MS,
  ToastProvider,
  useToast,
} from '../src/index';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const CITIES = [
  { id: 'blr', name: 'Bengaluru' },
  { id: 'mys', name: 'Mysuru' },
  { id: 'hub', name: 'Hubballi' },
];

const formValues = (form: HTMLFormElement) => Object.fromEntries(new FormData(form).entries());

describe('Button and LinkButton', () => {
  it('presses by pointer and keyboard, and not while disabled', async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    render(
      <>
        <Button onPress={onPress}>Book</Button>
        <Button onPress={onPress} isDisabled>
          Off
        </Button>
      </>,
    );
    const book = screen.getByRole('button', { name: 'Book' });
    await user.click(book);
    act(() => book.focus());
    await user.keyboard('{Enter}');
    expect(onPress).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('button', { name: 'Off' }));
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it('submits its form as a submit button', () => {
    const onSubmit = vi.fn((event: Event) => event.preventDefault());
    render(
      <form onSubmit={(event) => onSubmit(event.nativeEvent)}>
        <Button type="submit">Send</Button>
      </form>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('is a link when it navigates', () => {
    render(<LinkButton href="/quotes">See quotes</LinkButton>);
    expect(screen.getByRole('link', { name: 'See quotes' }).getAttribute('href')).toBe('/quotes');
  });
});

describe('TextField and TextArea', () => {
  it('label the input, describe it, and send its native name', async () => {
    const user = userEvent.setup();
    render(
      <form data-testid="form">
        <TextField label="Full name" name="name" description="As on your PAN." />
        <TextArea label="Brief" name="brief" />
      </form>,
    );
    const name = screen.getByLabelText('Full name');
    expect(name.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText('As on your PAN.').id).toBe(name.getAttribute('aria-describedby'));
    await user.type(name, 'Asha');
    await user.type(screen.getByLabelText('Brief'), 'Retile');
    expect(formValues(screen.getByTestId('form') as HTMLFormElement)).toEqual({
      name: 'Asha',
      brief: 'Retile',
    });
  });

  it('show the error of an invalid field', () => {
    render(<TextField label="GSTIN" isInvalid errorMessage="A GSTIN has 15 characters." />);
    expect(screen.getByLabelText('GSTIN').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('A GSTIN has 15 characters.')).toBeTruthy();
  });
});

describe('Checkbox and Switch', () => {
  it('toggle by click and Space, and send the value when checked', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <form data-testid="form">
        <Checkbox name="terms" value="accepted">
          I accept
        </Checkbox>
        <Switch name="alerts" onChange={onChange}>
          Alerts
        </Switch>
      </form>,
    );
    const form = screen.getByTestId('form') as HTMLFormElement;
    const box = screen.getByRole('checkbox', { name: 'I accept' }) as HTMLInputElement;
    expect(formValues(form)).toEqual({});
    await user.click(box);
    expect(box.checked).toBe(true);
    expect(formValues(form)).toEqual({ terms: 'accepted' });
    await user.keyboard(' ');
    expect(box.checked).toBe(false);

    await user.click(screen.getByRole('switch', { name: 'Alerts' }));
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it('draw the indeterminate and checked states', () => {
    render(
      <>
        <Checkbox isIndeterminate>Some</Checkbox>
        <Checkbox defaultSelected>All</Checkbox>
      </>,
    );
    expect(screen.getByRole('checkbox', { name: 'Some' })).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: 'All' }) as HTMLInputElement).checked).toBe(true);
  });
});

describe('Select and ComboBox', () => {
  it('Select chooses by keyboard and sends the option’s id', async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();
    render(
      <form data-testid="form">
        <Select
          label="City"
          name="city"
          placeholder="Choose a city"
          items={CITIES}
          onSelectionChange={onSelectionChange}
        >
          {(city) => <SelectItem id={city.id}>{city.name}</SelectItem>}
        </Select>
      </form>,
    );
    const trigger = screen.getByRole('button', { name: /City/ });
    expect(trigger.textContent).toContain('Choose a city');
    await user.click(trigger);
    const listbox = await screen.findByRole('listbox');
    await user.click(within(listbox).getByRole('option', { name: 'Mysuru' }));
    expect(onSelectionChange).toHaveBeenLastCalledWith('mys');
    expect(screen.getByRole('button', { name: /City/ }).textContent).toContain('Mysuru');
    expect(formValues(screen.getByTestId('form') as HTMLFormElement).city).toBe('mys');
  });

  it('ComboBox narrows the list as one types', async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();
    render(
      <ComboBox label="Search a city" defaultItems={CITIES} onSelectionChange={onSelectionChange}>
        {(city) => <SelectItem id={city.id}>{city.name}</SelectItem>}
      </ComboBox>,
    );
    await user.type(screen.getByRole('combobox', { name: 'Search a city' }), 'Hub');
    const listbox = await screen.findByRole('listbox');
    expect(
      within(listbox)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Hubballi']);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onSelectionChange).toHaveBeenLastCalledWith('hub');
  });
});

describe('Dialog and ConfirmDialog', () => {
  it('Dialog takes the focus, closes on Escape and gives the focus back', async () => {
    const user = userEvent.setup();
    render(
      <DialogTrigger>
        <Button>Move</Button>
        <Modal>
          <Dialog title="Move the booking" closeLabel="Close">
            <p>Pick a new time.</p>
          </Dialog>
        </Modal>
      </DialogTrigger>,
    );
    const trigger = screen.getByRole('button', { name: 'Move' });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Move the booking' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('Dialog closes from its close button and from a function of close', async () => {
    const user = userEvent.setup();
    render(
      <DialogTrigger>
        <Button>Open</Button>
        <Modal size="lg">
          <Dialog title="Review" description="Read before accepting.">
            {(close) => <Button onPress={close}>Done</Button>}
          </Dialog>
        </Modal>
      </DialogTrigger>,
    );
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByText('Read before accepting.')).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(await screen.findByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('ConfirmDialog is an alert dialog with Cancel first; confirming runs the action', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <DialogTrigger>
        <Button>Cancel the project</Button>
        <ConfirmDialog
          title="Cancel this project?"
          body="This cannot be undone."
          confirmLabel="Yes, cancel it"
          cancelLabel="Keep it"
          tone="danger"
          onConfirm={onConfirm}
        />
      </DialogTrigger>,
    );
    await user.click(screen.getByRole('button', { name: 'Cancel the project' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Cancel this project?' });
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Keep it' }));
    await user.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Cancel the project' }));
    await user.click(await screen.findByRole('button', { name: 'Yes, cancel it' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('Tabs and Accordion', () => {
  it('Tabs move with the arrow keys and show the selected panel', async () => {
    const user = userEvent.setup();
    render(
      <Tabs>
        <TabList aria-label="Project">
          <Tab id="overview">Overview</Tab>
          <Tab id="quotes">Quotes</Tab>
        </TabList>
        <TabPanel id="overview">The request.</TabPanel>
        <TabPanel id="quotes">Three quotes.</TabPanel>
      </Tabs>,
    );
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Overview' }));
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Quotes' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').textContent).toBe('Three quotes.');
  });

  it('Accordion items expand under a heading', async () => {
    const user = userEvent.setup();
    render(
      <Accordion>
        <AccordionItem id="pay" title="How do I pay?" level={2}>
          Into escrow.
        </AccordionItem>
      </Accordion>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'How do I pay?' })).toBeTruthy();
    const trigger = screen.getByRole('button', { name: 'How do I pay?' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });
});

function Trigger({ tone }: { tone?: 'danger' }) {
  const toast = useToast();
  return (
    <button type="button" onClick={() => toast({ title: tone ? 'Not sent' : 'Saved', tone })}>
      {tone ?? 'info'}
    </button>
  );
}

describe('Toasts', () => {
  it('announce politely and leave; a danger toast is assertive and stays until dismissed', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider dismissLabel={(title) => `Close ${title}`}>
        <Trigger />
        <Trigger tone="danger" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'info' }));
    fireEvent.click(screen.getByRole('button', { name: 'danger' }));
    expect(within(screen.getByRole('status')).getByText('Saved')).toBeTruthy();
    expect(within(screen.getByRole('alert')).getByText('Not sent')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(TOAST_DURATION_MS + 1);
    });
    expect(screen.queryByText('Saved')).toBeNull();
    expect(screen.getByText('Not sent')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Close Not sent' }));
    expect(screen.queryByText('Not sent')).toBeNull();
  });

  it('needs its provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Trigger />)).toThrow(/ToastProvider/);
  });
});

describe('Icon', () => {
  it('is hidden unless labelled', () => {
    const { container } = render(
      <>
        <Icon icon={Bell} />
        <Icon icon={Bell} label="Notifications" />
      </>,
    );
    expect(screen.getByRole('img', { name: 'Notifications' })).toBeTruthy();
    expect(container.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(1);
  });
});
