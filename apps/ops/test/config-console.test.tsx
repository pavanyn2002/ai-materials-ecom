// The configuration console's screens (config-console-screens.md; FS-08): a provider test's words
// and its action (providers:manage, the result in the URL, never a secret), the providers page,
// a document template's form read into the register's body, its check, save and printed sample
// (core-api's allow-listed HTML only, on its own page, from Ops' own pages), and a configuration
// version's page (values only for config:read). The session, core-api and the redirect are faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = { GET: vi.fn(), POST: vi.fn() };
const permissions = { list: [] as string[] };
const staff = () => ({
  token: 'tok',
  userId: 'usr_me',
  displayName: null,
  roles: ['admin'],
  permissions: permissions.list,
});

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
  usePathname: () => '/settings',
}));
vi.mock('../src/lib/server', () => ({
  coreApi: () => api,
  requireStaff: async () => staff(),
  staffOrNull: async () => (permissions.list.length ? staff() : null),
  can: (s: { permissions: string[] }, p: string) => s.permissions.includes(p),
}));
vi.mock('../src/lib/same-origin', () => ({
  fromOps: (request: Request) => request.headers.get('origin') === 'https://ops.example',
}));

const lib = await import('../src/lib/config-console');
const { testProvider } = await import('../src/app/(settings)/settings/providers/actions');
const { default: ProvidersPage } = await import('../src/app/(settings)/settings/providers/page');
const { checkTemplate, saveTemplate } =
  await import('../src/app/(settings)/settings/documents/actions');
const { POST: sample } =
  await import('../src/app/(settings)/settings/documents/[kind]/sample/route');
const { default: DocumentPage } =
  await import('../src/app/(settings)/settings/documents/[kind]/page');
const { default: VersionPage } = await import('../src/app/(settings)/settings/versions/[id]/page');

const ITEM = 'cfi_0123456789ABCDEFGHJKMNPQRS';
const VERSION = 'cvr_0123456789ABCDEFGHJKMNPQRS';

const form = (entries: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.append(k, v);
  return f;
};

const redirectOf = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('no redirect');
};

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  permissions.list = [];
});

describe('the console’s words', () => {
  it('says a test’s outcome and keeps only known reasons in the URL', () => {
    expect(lib.testText('ok')).toMatch(/passed/);
    expect(lib.testText(null)).toMatch(/passed/);
    expect(lib.testText('secret_missing')).toBe('Its secret has not been put yet.');
    expect(lib.testText('something new')).toBe('The test failed.');
    expect(lib.testReason(null)).toBe('ok');
    expect(lib.testReason('timeout')).toBe('timeout');
    expect(lib.testReason('<script>')).toBe('failed');
  });

  it('reads a template’s form into the register’s body and key', () => {
    const fields = {
      documentKind: 'toolkit.quote',
      scope: '',
      language: 'hi',
      variableSet: '1',
      html: '<p>{{number}}</p>',
      note: ' First go ',
    };
    expect(lib.templateDraftFrom(fields, ['en', 'hi', 'kn'])).toEqual({
      ok: true,
      draft: {
        kind: 'document_template',
        key: 'toolkit.quote:default:hi',
        body: {
          documentKind: 'toolkit.quote',
          scope: 'default',
          language: 'hi',
          variableSet: 1,
          html: '<p>{{number}}</p>',
        },
        note: 'First go',
      },
    });
    const state = lib.templateDraftFrom({ ...fields, scope: '29', note: '' }, ['en', 'hi']);
    expect(state.ok && state.draft.key).toBe('toolkit.quote:state:29:hi');
    expect(state.ok && 'note' in state.draft).toBe(false);
    const fail = (over: Partial<typeof fields>) =>
      lib.templateDraftFrom({ ...fields, ...over }, ['en', 'hi']);
    expect(fail({ scope: 'Karnataka' })).toEqual({ ok: false, error: 'template_scope' });
    expect(fail({ language: 'kn' })).toEqual({ ok: false, error: 'template_language' });
    expect(fail({ html: ' ' })).toEqual({ ok: false, error: 'template_html' });
    expect(fail({ documentKind: 'Bad Kind' })).toEqual({ ok: false, error: 'form' });
    expect(fail({ variableSet: 'x' })).toEqual({ ok: false, error: 'form' });
    expect(fail({ note: 'x'.repeat(501) })).toEqual({ ok: false, error: 'item_note' });
    expect(lib.scopeOf('state:07')).toBe('state:07');
    expect(lib.scopeOf('default')).toBe('default');
  });

  it('says a version’s values and changes', () => {
    expect(lib.valueText(undefined)).toBe('—');
    expect(lib.valueText('plain')).toBe('plain');
    expect(lib.valueText({ a: 1 })).toBe('{"a":1}');
    expect(lib.valueText('x'.repeat(170), 160)).toMatch(/… \(10 more characters\)$/);
    expect(lib.itemChangeText({ action: 'retired', revision: 3, before: null })).toBe(
      'Retired revision 3',
    );
    expect(lib.itemChangeText({ action: 'activated', revision: 4, before: { revision: 3 } })).toBe(
      'Revision 4 replaced revision 3',
    );
    expect(lib.itemChangeText({ action: 'activated', revision: 1, before: null })).toMatch(/new/);
  });
});

describe('a provider’s test connection', () => {
  it('needs providers:manage and a register item', async () => {
    expect(
      await redirectOf(testProvider(form({ itemId: ITEM, returnTo: '/settings/providers' }))),
    ).toBe('redirect:/settings/providers?error=providers_forbidden');
    permissions.list = ['providers:manage'];
    expect(await redirectOf(testProvider(form({ itemId: 'nope' })))).toBe(
      'redirect:/settings/customise?error=form',
    );
    expect(api.POST).not.toHaveBeenCalled();
  });

  it('goes through core-api’s route and comes back with the reason only', async () => {
    permissions.list = ['providers:manage'];
    api.POST.mockResolvedValue({
      data: { itemId: ITEM, revision: 2, ok: false, reason: 'credentials_refused', message: 'x' },
    });
    const back = '/settings/customise/provider_instance/logistics:shiprocket';
    expect(await redirectOf(testProvider(form({ itemId: ITEM, returnTo: back })))).toBe(
      `redirect:${back}?tested=${ITEM}&result=credentials_refused#tested`,
    );
    expect(api.POST).toHaveBeenCalledWith('/admin/customise/providers/{itemId}/test', {
      params: { path: { itemId: ITEM } },
    });
    api.POST.mockResolvedValue({ data: { itemId: ITEM, revision: 2, ok: true, reason: null } });
    expect(
      await redirectOf(testProvider(form({ itemId: ITEM, returnTo: '/settings/providers' }))),
    ).toBe(`redirect:/settings/providers?tested=${ITEM}&result=ok#tested`);
    api.POST.mockResolvedValue({ error: { error: { code: 'RATE_LIMITED' } } });
    expect(await redirectOf(testProvider(form({ itemId: ITEM, returnTo: 'https://evil' })))).toBe(
      'redirect:/settings/customise?error=RATE_LIMITED',
    );
    api.POST.mockRejectedValue(new Error('down'));
    expect(await redirectOf(testProvider(form({ itemId: ITEM })))).toBe(
      'redirect:/settings/customise?error=customise_unavailable',
    );
  });
});

describe('the providers page', () => {
  const listing = {
    adapters: [
      {
        kind: 'logistics',
        name: 'mock',
        label: 'Mock courier',
        configSchema: null,
        secretNames: [],
        webhooks: false,
        production: false,
        capabilities: [],
      },
      {
        kind: 'logistics',
        name: 'shiprocket',
        label: 'Shiprocket',
        configSchema: null,
        secretNames: ['email', 'password'],
        webhooks: true,
        production: true,
        capabilities: [],
      },
    ],
    remote: [{ kind: 'payments', service: 'payments', adapters: ['mock', 'razorpay'] }],
    instances: [
      {
        key: 'logistics:shiprocket',
        itemId: ITEM,
        revision: 2,
        kind: 'logistics',
        adapter: 'shiprocket',
        active: true,
        ready: false,
        problem: 'secret_missing',
      },
    ],
    tests: [
      {
        itemId: ITEM,
        revision: 2,
        ok: false,
        reason: 'secret_missing',
        message: 'The secret is missing.',
        testedAt: '2026-11-26T06:00:00.000Z',
      },
    ],
  };
  const page = async (query: Record<string, string> = {}) =>
    renderToStaticMarkup(await ProvidersPage({ searchParams: Promise.resolve(query) }));

  it('lists instances, adapters and the secret’s key names, never a value', async () => {
    permissions.list = ['customise:read', 'providers:manage'];
    api.GET.mockResolvedValue({ data: listing });
    const html = await page({ tested: ITEM, result: 'secret_missing' });
    expect(html).toContain('logistics:shiprocket');
    expect(html).toContain('Not ready');
    expect(html).toContain('Its secret has not been put yet.');
    expect(html).toContain('Its secret holds: email, password.');
    expect(html).toContain('Stand-in: not in production');
    expect(html).toContain('Test connection');
    expect(html).toContain('razorpay');
  });

  it('shows no test button without providers:manage, and is absent without customise:read', async () => {
    permissions.list = ['customise:read'];
    api.GET.mockResolvedValue({ data: listing });
    expect(await page()).not.toContain('Test connection');
    permissions.list = [];
    await expect(page()).rejects.toThrow('not found');
  });
});

describe('a document template', () => {
  const kinds = {
    documents: [
      {
        kind: 'toolkit.quote',
        label: 'Toolkit quote',
        statutory: false,
        version: 1,
        variables: {
          scalars: ['number', 'client'],
          blocks: ['notes'],
          partials: [{ name: 'statutory.lines', locked: true }],
          lists: [{ path: 'lines', scalars: ['name'], blocks: [], partials: [] }],
        },
        shipped: '<h1>{{number}}</h1>',
        samples: 2,
      },
    ],
  };

  it('shows its variables and the editor, starting from the shipped template', async () => {
    permissions.list = ['customise:read', 'customise:manage'];
    api.GET.mockResolvedValue({ data: kinds });
    const html = renderToStaticMarkup(
      await DocumentPage({
        params: Promise.resolve({ kind: 'toolkit.quote' }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(html).toContain('{{number}}, {{client}}');
    expect(html).toContain('Locked: must print');
    expect(html).toContain('{{#each lines}}');
    expect(html).toContain('&lt;h1&gt;{{number}}&lt;/h1&gt;');
    expect(html).toContain('Save as a new revision');
    expect(html).toContain('/settings/documents/toolkit.quote/sample');
    await expect(
      DocumentPage({
        params: Promise.resolve({ kind: 'nope.kind' }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow('not found');
  });

  it('checks it with core-api’s preview and says what activation would refuse', async () => {
    permissions.list = ['customise:read'];
    api.POST.mockResolvedValue({ data: { problems: ['statutory.lines is missing'], html: null } });
    const state = await checkTemplate(
      null,
      form({ documentKind: 'toolkit.quote', html: '<p>x</p>' }),
    );
    expect(api.POST).toHaveBeenCalledWith('/admin/customise/documents/preview', {
      body: { documentKind: 'toolkit.quote', html: '<p>x</p>', sample: 0 },
    });
    expect(state).toEqual({
      ok: false,
      message: 'Activation would refuse it as it is:',
      problems: ['statutory.lines is missing'],
      printable: false,
    });
    api.POST.mockResolvedValue({ data: { problems: [], html: '<p>x</p>' } });
    expect(
      await checkTemplate(null, form({ documentKind: 'toolkit.quote', html: '<p>x</p>' })),
    ).toMatchObject({
      ok: true,
      printable: true,
    });
    expect((await checkTemplate(null, form({ documentKind: 'toolkit.quote', html: '' }))).ok).toBe(
      false,
    );
    permissions.list = [];
    expect((await checkTemplate(null, form({ documentKind: 'toolkit.quote', html: 'x' }))).ok).toBe(
      false,
    );
  });

  it('saves it as the register’s revision, for customise:manage only', async () => {
    const fields = {
      documentKind: 'toolkit.quote',
      scope: '',
      language: 'en',
      variableSet: '1',
      html: '<p>{{number}}</p>',
    };
    permissions.list = ['customise:read'];
    expect((await saveTemplate(null, form(fields))).ok).toBe(false);
    expect(api.POST).not.toHaveBeenCalled();
    permissions.list = ['customise:manage'];
    api.POST.mockResolvedValue({ data: { status: 'active', key: 'toolkit.quote:default:en' } });
    expect(await redirectOf(saveTemplate(null, form(fields)))).toBe(
      'redirect:/settings/customise/document_template/toolkit.quote%3Adefault%3Aen?notice=item_saved',
    );
    expect(api.POST.mock.calls[0]![1].body).toMatchObject({
      kind: 'document_template',
      key: 'toolkit.quote:default:en',
      body: { html: '<p>{{number}}</p>', variableSet: 1 },
    });
    api.POST.mockResolvedValue({
      error: { error: { code: 'VALIDATION_FAILED', details: { problems: ['too long'] } } },
    });
    const refused = await saveTemplate(null, form(fields));
    expect(refused.ok).toBe(false);
    expect((await saveTemplate(null, form({ ...fields, scope: 'KA' }))).message).toMatch(
      /two-digit/,
    );
  });

  it('prints the sample on its own page, only core-api’s allow-listed HTML, from Ops only', async () => {
    const post = (origin: string, body: Record<string, string>) =>
      sample(
        new Request('https://ops.example/settings/documents/toolkit.quote/sample', {
          method: 'POST',
          headers: { origin },
          body: form(body),
        }) as never,
        { params: Promise.resolve({ kind: 'toolkit.quote' }) },
      );
    expect((await post('https://evil.example', { html: '<p>x</p>' })).status).toBe(403);
    expect((await post('https://ops.example', { html: '<p>x</p>' })).status).toBe(401);
    permissions.list = ['customise:read'];
    expect((await post('https://ops.example', { html: ' ' })).status).toBe(422);
    api.POST.mockResolvedValue({ data: { problems: ['script tags are not allowed'], html: null } });
    const off = await post('https://ops.example', { html: '<script>alert(1)</script>' });
    expect(off.status).toBe(422);
    expect(await off.text()).not.toContain('<script>');
    api.POST.mockResolvedValue({ data: { problems: [], html: '<p>Quote 12</p>' } });
    const printed = await post('https://ops.example', { html: '<p>Quote {{number}}</p>' });
    expect(printed.status).toBe(200);
    expect(await printed.text()).toBe('<p>Quote 12</p>');
    expect(printed.headers.get('content-security-policy')).toMatch(/^sandbox; default-src 'none'/);
    expect(printed.headers.get('x-content-type-options')).toBe('nosniff');
    api.POST.mockResolvedValue({ error: { error: { code: 'NOT_FOUND' } } });
    expect((await post('https://ops.example', { html: '<p>x</p>' })).status).toBe(502);
  });
});

describe('a configuration version', () => {
  const version = (valuesShown: boolean) => ({
    id: VERSION,
    number: 7,
    label: 'Ad bids raised',
    source: 'draft',
    packageId: null,
    settingCount: 1,
    itemCount: 1,
    createdBy: 'usr_me',
    createdAt: '2026-11-25T06:00:00.000Z',
    current: false,
    settings: [
      {
        rowId: 'set_1',
        key: 'ads.campaigns.min_bid_paise',
        scope: 'global',
        value: valuesShown ? 300 : null,
        validFrom: '2026-11-25T06:00:00.000Z',
        before: { rowId: 'set_0', value: valuesShown ? 200 : null },
      },
    ],
    items: [
      {
        itemId: 'cfi_1',
        kind: 'provider_instance',
        key: 'logistics:shiprocket',
        revision: 2,
        action: 'activated',
        before: { itemId: 'cfi_0', revision: 1 },
      },
    ],
    valuesShown,
  });
  const page = async () =>
    renderToStaticMarkup(
      await VersionPage({
        params: Promise.resolve({ id: VERSION }),
        searchParams: Promise.resolve({}),
      }),
    );

  it('shows each change, values for config:read, and the rollback for an admin', async () => {
    permissions.list = ['customise:read', 'customise:manage', 'config:read'];
    api.GET.mockResolvedValue({ data: version(true) });
    const html = await page();
    expect(html).toContain('Version 7');
    expect(html).toContain('ads.campaigns.min_bid_paise');
    expect(html).toContain('>200<');
    expect(html).toContain('>300<');
    expect(html).toContain('Revision 2 replaced revision 1');
    expect(html).toContain('/settings/customise/provider_instance/logistics%3Ashiprocket');
    expect(html).toContain('Roll back to version 7');
  });

  it('hides values from a reader of Customise only, and is absent for a bad id', async () => {
    permissions.list = ['customise:read'];
    api.GET.mockResolvedValue({ data: version(false) });
    const html = await page();
    expect(html).toContain('Values are shown to staff who read settings');
    expect(html).not.toContain('Before');
    expect(html).not.toContain('Roll back');
    api.GET.mockResolvedValue({ error: { error: { code: 'NOT_FOUND' } } });
    await expect(page()).rejects.toThrow('not found');
    await expect(
      VersionPage({ params: Promise.resolve({ id: 'x' }), searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('not found');
  });
});
