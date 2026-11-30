// The Settings console's server half (configuration.md §4.1, R2-72): a refused save keeps what was
// typed and names the problem, an outage reads as "unavailable" rather than "not found" or a crash,
// and a row's irreversible steps ask first, each button naming its setting.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SettingDefinition, SettingRow } from '../src/lib/settings';

const api = { GET: vi.fn(), POST: vi.fn() };
const coreApi = vi.fn(() => api);
/** The signed-in staff's permissions; a test may narrow them. */
const ADMIN = ['config:read', 'commerce:manage', 'config:activate'];
const viewer = { permissions: ADMIN };

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  notFound: vi.fn(() => {
    throw new Error('not-found');
  }),
}));
vi.mock('../src/lib/server', () => ({
  coreApi: () => coreApi(),
  requireStaff: async () => ({
    token: 'tok',
    userId: 'usr_me',
    displayName: null,
    roles: ['admin'],
    permissions: viewer.permissions,
  }),
  can: (staff: { permissions: string[] }, p: string) => staff.permissions.includes(p),
}));

const { saveSetting } = await import('../src/app/(settings)/settings/actions');
const { attempt, registry, requireCustomiseReader, requireSettingsReader } =
  await import('../src/app/(settings)/settings/data');
const { RowActions } = await import('../src/app/(settings)/settings/parts');

const DEFINITION: SettingDefinition = {
  key: 'commerce.samples.max_per_order',
  type: { kind: 'int', min: 1, max: 20 },
  unit: 'count',
  default: 5,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'commerce:manage',
  scopes: ['default'],
  public: true,
  policy: null,
  tags: [],
  group: 'Storefront › Samples',
  label: 'Samples per order',
  help: 'Most samples in one checkout.',
};

const saveForm = (value: string) => {
  const form = new FormData();
  form.set('key', DEFINITION.key);
  form.set('returnTo', '/settings/storefront-samples');
  form.set('value', value);
  form.set('note', 'fewer');
  return form;
};

beforeEach(() => {
  vi.clearAllMocks();
  viewer.permissions = ADMIN;
  api.GET.mockResolvedValue({ data: { settings: [DEFINITION] } });
});

describe('saving a new value', () => {
  it('keeps what was typed and names the problem core-api found', async () => {
    api.POST.mockResolvedValue({
      error: {
        error: {
          code: 'SETTING_INVALID',
          message: 'no',
          details: { problems: ['must be between 1 and 20'] },
        },
      },
    });
    const refused = await saveSetting(null, saveForm('3'));
    expect(refused).toEqual({
      message: expect.stringMatching(/does not fit .* outside the limits under the box/),
      field: 'value',
      typed: { value: ['3'], validFrom: '', citation: '', note: 'fewer' },
    });
  });

  it('says so when the drafts limit is reached', async () => {
    api.POST.mockResolvedValue({ error: { error: { code: 'SETTING_DRAFTS_LIMIT' } } });
    const refused = await saveSetting(null, saveForm('3'));
    expect(refused.message).toMatch(/most drafts/);
    expect(refused.field).toBeNull();
  });

  it('refuses a value out of bounds before asking core-api', async () => {
    const refused = await saveSetting(null, saveForm('30'));
    expect(refused.field).toBe('value');
    expect(refused.typed.value).toEqual(['30']);
    expect(api.POST).not.toHaveBeenCalled();
  });

  it('reads an outage as unavailable, never as an unknown setting', async () => {
    api.GET.mockRejectedValue(new TypeError('fetch failed'));
    expect((await saveSetting(null, saveForm('3'))).message).toMatch(/Settings are unavailable/);
    api.GET.mockResolvedValue({ data: { settings: [DEFINITION] } });
    api.POST.mockRejectedValue(new TypeError('fetch failed'));
    expect((await saveSetting(null, saveForm('3'))).message).toMatch(/Settings are unavailable/);
  });

  it('returns to the setting on its page once saved', async () => {
    api.POST.mockResolvedValue({ data: { status: 'active' } });
    await expect(saveSetting(null, saveForm('3'))).rejects.toThrow(
      'redirect:/settings/storefront-samples?notice=setting_saved#commerce.samples.max_per_order',
    );
  });
});

describe('reads', () => {
  it('reports a registry outage as failed instead of throwing', async () => {
    api.GET.mockRejectedValue(new TypeError('fetch failed'));
    await expect(registry('down')).resolves.toEqual({ definitions: [], failed: true });
  });

  it('gives each read its refusal as a code', async () => {
    await expect(attempt(async () => ({ data: 1 }))).resolves.toEqual({
      data: 1,
      error: undefined,
    });
    await expect(
      attempt(async () => ({ error: { error: { code: 'RATE_LIMITED' } } })),
    ).resolves.toEqual({ data: undefined, error: 'RATE_LIMITED' });
    await expect(
      attempt(async () => {
        throw new TypeError('fetch failed');
      }),
    ).resolves.toEqual({ data: undefined, error: 'settings_unavailable' });
  });
});

describe('who reads the settings pages', () => {
  it('sends staff who read only Customise to it, and others to their approvals', async () => {
    expect((await requireSettingsReader()).userId).toBe('usr_me');
    viewer.permissions = ['customise:read'];
    await expect(requireSettingsReader()).rejects.toThrow('redirect:/settings/customise');
    expect((await requireCustomiseReader()).userId).toBe('usr_me');
    // Any staff member may be an approver (R3-27): Approvals is theirs; Customise is not.
    viewer.permissions = [];
    await expect(requireSettingsReader()).rejects.toThrow('redirect:/settings/approvals');
    await expect(requireCustomiseReader()).rejects.toThrow('not-found');
    viewer.permissions = ADMIN;
  });
});

describe('a row’s steps', () => {
  const row = {
    id: 'cfv_01J00000000000000000000000',
    key: DEFINITION.key,
    scope: 'default',
    value: 3,
    status: 'draft',
    approval: 'two',
    createdBy: 'usr_other',
    createdAt: '2026-10-22T06:30:00.000Z',
    activatedBy: null,
    activatedAt: null,
    closedBy: null,
    closedAt: null,
    validFrom: null,
    citation: null,
    note: null,
  } as unknown as SettingRow;
  const staff = {
    token: 'tok',
    userId: 'usr_me',
    displayName: null,
    roles: ['admin'],
    permissions: ['commerce:manage', 'config:activate'],
  };
  const render = (r: SettingRow) =>
    renderToStaticMarkup(
      <RowActions
        row={r}
        definition={DEFINITION}
        staff={staff}
        returnTo="/settings/approvals"
        now={new Date('2026-10-22T07:00:00.000Z')}
      />,
    );

  it('asks before activating or rejecting, and names the setting on every button', () => {
    const html = render(row);
    expect(html.match(/<details>/g)).toHaveLength(2);
    expect(html).toMatch(
      /<summary[^>]*>Activate…<span class="ui-visually-hidden"> Samples per order: 3/,
    );
    expect(html).toMatch(
      /<summary[^>]*>Reject…<span class="ui-visually-hidden"> Samples per order: 3/,
    );
    expect(html).toContain('It applies at once. It cannot be undone');
    expect(html).toContain('A rejected draft cannot be reopened.');
    expect(html).toMatch(/Yes, reject<span class="ui-visually-hidden"> Samples per order: 3/);
  });

  it('withdraws the viewer’s own draft without a second question', () => {
    const html = render({ ...row, createdBy: 'usr_me' } as SettingRow);
    expect(html).not.toContain('Activate');
    expect(html).toMatch(/>Withdraw<span class="ui-visually-hidden"> Samples per order: 3/);
    expect(html).toContain('You drafted this');
  });
});
