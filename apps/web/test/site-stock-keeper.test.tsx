// A site's keeping form and its drafts (docs/design/site-inventory.md S5 to S9; TD-26): the fields
// each kind asks for, a draft kept on the device before it is sent, what core-api's answer does to
// it (taken, refused with its reason, or kept unsynced when nothing answered), sending again on
// opening the page, on "Send now" and when the connection returns, and discarding a refused one.
// The component is called as a function (shallow.ts); the rules are in site-stock.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { current, elements, mount, textOf, type Found } from './shallow';

const hooks = vi.hoisted(() => ({
  send: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('react', async (importOriginal) => {
  const real = await importOriginal<typeof import('react')>();
  return {
    ...real,
    useState: (initial: unknown) =>
      current.shallow ? current.shallow.useState(initial) : real.useState(initial),
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) =>
      current.shallow ? current.shallow.useEffect(effect) : real.useEffect(effect, deps),
    useCallback: <T,>(fn: T, deps: unknown[]) =>
      current.shallow ? fn : real.useCallback(fn as never, deps),
  };
});
vi.mock('../src/i18n/client', async () => {
  const { translator } = await import('../src/i18n/catalogue');
  return {
    useLocale: () => 'en',
    useT: (catalogue: Parameters<typeof translator>[1]) => translator('en', catalogue),
  };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: hooks.refresh }) }));
vi.mock('../src/app/account/(signed-in)/purchases/stock/actions', () => ({
  sendStockDraft: hooks.send,
}));

const { SiteStockKeeper } = await import('../src/components/account/site-stock-keeper');
const { draftsKey } = await import('../src/lib/account/site-stock');
type StockDraft = import('../src/lib/account/site-stock').StockDraft;

const ORG = `org_${'T'.repeat(26)}`;
const SITE = `pcx_${'S'.repeat(26)}`;
const OTHER_SITE = `pcx_${'Q'.repeat(26)}`;
const USER = 'usr_1';
const TILES = `ssb_${'1'.repeat(26)}`;
const SAND = `ssb_${'2'.repeat(26)}`;
const ISSUE = `ssm_${'3'.repeat(26)}`;
const KEY = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

/** A browser's local storage, or one that refuses (blocked or full). */
function storage(refuse = false) {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (k: string) => {
      if (refuse) throw new Error('blocked');
      return items.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      if (refuse) throw new Error('full');
      items.set(k, v);
    },
  };
}
let store = storage();
const listeners = new Map<string, () => void>();

/** A form's fields, as `new FormData(form)` reads them here. */
class FakeForm {
  constructor(readonly fields: Record<string, string>) {}
  reset = vi.fn();
}
const RealFormData = globalThis.FormData;
class FormDataOf extends RealFormData {
  constructor(form?: FakeForm) {
    super();
    for (const [k, v] of Object.entries(form?.fields ?? {})) this.set(k, v);
  }
}

beforeEach(() => {
  store = storage();
  listeners.clear();
  hooks.send.mockReset();
  hooks.refresh.mockReset();
  vi.stubGlobal('FormData', FormDataOf);
  vi.stubGlobal('window', {
    get localStorage() {
      return store;
    },
    addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const lines = [
  { id: TILES, name: 'Grey floor tile', lot: 'L-7', available: 40 },
  { id: SAND, name: 'River sand', lot: '', available: 9 },
];
const issues = [
  { id: ISSUE, balanceId: TILES, crew: 'Ravi crew', outstanding: 6 },
  { id: `ssm_${'4'.repeat(26)}`, balanceId: SAND, crew: 'Other crew', outstanding: 2 },
];
const props = { orgId: ORG, contextId: SITE, userId: USER, lines, issues, mayCount: true };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const draft = (n: number, over: Partial<StockDraft> = {}): StockDraft => ({
  key: KEY(n),
  orgId: ORG,
  contextId: SITE,
  body: {
    kind: 'consumption',
    balanceId: TILES,
    occurredAt: '2026-11-20T06:00:00.000Z',
    quantity: n,
  },
  at: '2026-11-20T06:00:00.000Z',
  refused: null,
  ...over,
});
const keep = (drafts: StockDraft[]) =>
  store.items.set(draftsKey(USER, ORG), JSON.stringify(drafts));
const kept = () => JSON.parse(store.items.get(draftsKey(USER, ORG)) ?? '[]') as StockDraft[];

const named = (tree: unknown, name: string) => elements(tree).find((el) => el.props.name === name);
const optionsOf = (el: Found | undefined) =>
  elements(el?.props.children).map((o) => String(o.props.value));
const choose = (tree: unknown, name: string, value: string) =>
  (named(tree, name)!.props.onChange as (e: object) => void)({ target: { value } });
const button = (tree: unknown, words: string) =>
  elements(tree).find((el) => el.type === 'button' && textOf(el.props.children).includes(words));
async function submit(page: { view(): unknown }, fields: Record<string, string>) {
  const form = new FakeForm(fields);
  const preventDefault = vi.fn();
  const onSubmit = elements(page.view()).find((el) => el.type === 'form')!.props.onSubmit as (
    e: object,
  ) => void;
  onSubmit({ preventDefault, currentTarget: form });
  await settle();
  await settle();
  return { form, preventDefault };
}

describe('the form', () => {
  it('asks what each kind needs, counting only for a corrector', () => {
    // Arrange
    const page = mount(SiteStockKeeper, props);

    // Act
    const issue = page.view();
    choose(issue, 'kind', 'consumption');
    const used = page.view();
    choose(used, 'kind', 'crew_return');
    const returned = page.view();
    choose(returned, 'kind', 'waste');
    choose(page.view(), 'balanceId', SAND);
    const wasted = page.view();
    choose(wasted, 'kind', 'count');
    const counted = page.view();
    const keeper = mount(SiteStockKeeper, { ...props, mayCount: false }).view();

    // Assert
    expect(optionsOf(named(issue, 'kind'))).toContain('count');
    expect(optionsOf(named(keeper, 'kind'))).not.toContain('count');
    expect(textOf(issue)).toContain('Grey floor tile · Lot L-7');
    expect(named(issue, 'crew')).toBeDefined();
    expect(named(issue, 'issueId')).toBeUndefined();
    expect(optionsOf(named(used, 'issueId'))).toEqual(['', ISSUE]);
    expect(optionsOf(named(returned, 'issueId'))).toEqual([ISSUE]);
    expect(named(returned, 'issueId')!.props.required).toBe(true);
    expect(optionsOf(named(wasted, 'issueId'))).toEqual(['', `ssm_${'4'.repeat(26)}`]);
    expect(named(wasted, 'reason')).toBeDefined();
    expect(named(counted, 'counted')).toBeDefined();
    expect(named(counted, 'quantity')).toBeUndefined();
    expect(named(counted, 'expected')!.props.value).toBe(9);
    expect(named(counted, 'note')!.props.required).toBe(true);
    expect(textOf(counted)).not.toContain('Not synced yet');
  });

  it('chooses no line when the site holds none', () => {
    const tree = mount(SiteStockKeeper, { ...props, lines: [], issues: [] }).view();
    choose(tree, 'kind', 'count');
    expect(named(tree, 'balanceId')!.props.value).toBe('');
  });
});

describe('recording', () => {
  it('says what is wrong with the form, sending nothing', async () => {
    const page = mount(SiteStockKeeper, props);
    const { preventDefault } = await submit(page, {
      kind: 'issue',
      balanceId: TILES,
      quantity: '3',
    });
    expect(preventDefault).toHaveBeenCalled();
    expect(textOf(page.view())).toContain('Name the crew, in up to 80 characters.');
    expect(hooks.send).not.toHaveBeenCalled();
  });

  it('keeps the draft on the device, then forgets it once core-api takes it', async () => {
    // Arrange
    hooks.send.mockResolvedValue({ ok: true });
    const page = mount(SiteStockKeeper, props);

    // Act
    const { form } = await submit(page, {
      kind: 'issue',
      balanceId: TILES,
      quantity: '3',
      crew: 'Ravi crew',
    });

    // Assert
    expect(hooks.send).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: ORG, contextId: SITE, refused: null }),
    );
    expect(form.reset).toHaveBeenCalled();
    expect(hooks.refresh).toHaveBeenCalled();
    expect(textOf(page.view())).toContain('Recorded.');
    expect(kept()).toEqual([]);
  });

  it('keeps it unsynced when nothing answers or core-api is busy, and sends it on "Send now"', async () => {
    // Arrange
    hooks.send.mockRejectedValueOnce(new Error('offline'));
    const page = mount(SiteStockKeeper, props);

    // Act
    await submit(page, { kind: 'consumption', balanceId: TILES, quantity: '2' });
    const unsynced = page.view();
    hooks.send.mockResolvedValueOnce({ ok: false, error: 'RATE_LIMITED' });
    (button(unsynced, 'Send now')!.props.onClick as () => void)();
    await settle();
    const busy = page.view();
    hooks.send.mockResolvedValueOnce({ ok: true });
    (button(busy, 'Send now')!.props.onClick as () => void)();
    await settle();
    await settle();

    // Assert
    expect(textOf(unsynced)).toContain('No connection: kept on this device, not synced.');
    expect(textOf(unsynced)).toContain('Not synced yet');
    expect(textOf(unsynced)).toContain('Used: 2');
    expect(textOf(busy)).toContain('Not synced yet');
    expect(textOf(page.view())).not.toContain('Not synced yet');
    expect(hooks.refresh).toHaveBeenCalledTimes(1);
  });

  it('warns the same when core-api answers that it cannot take it now', async () => {
    hooks.send.mockResolvedValue({ ok: false, error: 'SITE_STOCK_UNAVAILABLE' });
    const page = mount(SiteStockKeeper, props);
    await submit(page, { kind: 'consumption', balanceId: TILES, quantity: '2' });
    expect(textOf(page.view())).toContain('No connection');
  });

  it('shows why core-api refused it, in words, and discards it', async () => {
    // Arrange
    hooks.send.mockResolvedValueOnce({ ok: false, error: 'ISSUE_SHORT' });
    const page = mount(SiteStockKeeper, props);

    // Act
    await submit(page, { kind: 'consumption', balanceId: TILES, quantity: '9', issueId: ISSUE });
    const refused = page.view();
    hooks.send.mockResolvedValueOnce({ ok: false, error: 'SOMETHING_NEW' });
    await submit(page, {
      kind: 'count',
      balanceId: TILES,
      counted: '38',
      expected: '40',
      note: 'Two broke',
    });
    const unknown = page.view();
    (button(unknown, 'Discard')!.props.onClick as () => void)();

    // Assert
    expect(textOf(refused)).toContain('That issue has fewer still with its crew.');
    expect(textOf(refused)).toContain('Not taken: That issue has fewer still with its crew.');
    expect(button(refused, 'Send now')).toBeUndefined();
    expect(textOf(unknown)).toContain('Something in the form was not right; try again.');
    expect(textOf(unknown)).toContain('Counted the store: 38');
    expect(kept()).toHaveLength(1);
  });
});

describe('the drafts kept on this device', () => {
  it('sends them on opening the page, stopping when nothing answers', async () => {
    // Arrange
    keep([draft(1), draft(2), draft(3, { contextId: OTHER_SITE })]);
    hooks.send.mockResolvedValueOnce({ ok: false, offline: true });

    // Act
    const page = mount(SiteStockKeeper, props);
    await settle();

    // Assert
    expect(hooks.send).toHaveBeenCalledTimes(1);
    expect(hooks.refresh).not.toHaveBeenCalled();
    expect(textOf(page.view())).toContain('Used: 1');
    expect(textOf(page.view())).not.toContain('Used: 3');
  });

  it('sends them all when the connection returns, past a refused one, then refreshes', async () => {
    // Arrange
    keep([draft(1), draft(2)]);
    hooks.send.mockResolvedValueOnce({ ok: false, offline: true });
    const page = mount(SiteStockKeeper, props);
    await settle();
    hooks.send
      .mockResolvedValueOnce({ ok: false, error: 'ISSUE_REQUIRED' })
      .mockResolvedValueOnce({ ok: true });

    // Act
    listeners.get('online')!();
    await settle();
    await settle();
    page.unmount();

    // Assert
    expect(hooks.send).toHaveBeenCalledTimes(3);
    expect(hooks.refresh).toHaveBeenCalledTimes(1);
    expect(kept()).toEqual([expect.objectContaining({ key: KEY(1), refused: 'ISSUE_REQUIRED' })]);
    expect(listeners.has('online')).toBe(false);
  });

  it('works on from the page when the device keeps nothing', async () => {
    // Arrange
    store = storage(true);
    hooks.send.mockResolvedValue({ ok: false, offline: true });
    const page = mount(SiteStockKeeper, props);

    // Act
    await submit(page, { kind: 'consumption', balanceId: TILES, quantity: '2' });

    // Assert
    expect(hooks.send).toHaveBeenCalledTimes(1);
    expect(textOf(page.view())).toContain('No connection');
  });
});
