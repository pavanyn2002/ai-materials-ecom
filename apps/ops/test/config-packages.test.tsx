// Configuration packages in the console (adaptability.md §10.1, §10.2, §10.4; FG-11): an import's
// and its items' states in words; the steps a viewer may take (the importer never activates an
// import holding a two-person item, someone without `config:activate` neither); the drafts a
// preview names; the export's query and file name; core-api's refusals as the console's codes; the
// actions (compare stores nothing, import opens the import's page, a conflict accepted only with
// the box ticked, activate and discard, preview of the accepted drafts); the pages and the
// download. The session, core-api and the redirect are faked.
import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfigImport, ImportEntry } from '../src/lib/config-packages';

const api = { GET: vi.fn(), POST: vi.fn() };
const me = { userId: 'usr_me' };
const permissions = { list: [] as string[] };
const staff = () => ({
  token: 'tok',
  userId: me.userId,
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
  usePathname: () => '/settings/packages',
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../src/lib/server', () => ({
  config: () => ({ OPS_URL: 'https://ops.example' }),
  coreApi: () => api,
  requireStaff: async () => staff(),
  staffOrNull: async () => (permissions.list.length ? staff() : null),
  can: (s: { permissions: string[] }, p: string) => s.permissions.includes(p),
}));

const lib = await import('../src/lib/config-packages');
const actions = await import('../src/app/(settings)/settings/packages/actions');
const { default: ListPage } = await import('../src/app/(settings)/settings/packages/page');
const { default: ImportPage } = await import('../src/app/(settings)/settings/packages/[id]/page');
const { GET: download } = await import('../src/app/api/customise/packages/export/route');

const IMP = 'cpi_0123456789ABCDEFGHJKMNPQRS';
const CFI = 'cfi_0123456789ABCDEFGHJKMNPQRS';
const CFV = 'cfv_0123456789ABCDEFGHJKMNPQRS';
const MANAGER = ['customise:read', 'customise:manage', 'config:activate', 'config:read'];

const entry = (over: Partial<ImportEntry> = {}): ImportEntry => ({
  id: '1',
  kind: 'custom_field',
  key: 'enquiries.budget',
  revision: 2,
  checksum: 'abc',
  environmentSpecific: false,
  requires: [],
  problems: [],
  change: 'changed',
  reason: null,
  local: { id: 'cfi_x', revision: 1, checksum: 'old' },
  localDrafts: [],
  diff: { changes: [{ path: 'label', before: 'Budget', after: 'Your budget' }], truncated: false },
  twoPerson: false,
  unmet: [],
  decision: null,
  draft: null,
  decidedBy: null,
  decidedAt: null,
  ...over,
});
const imported = (over: Partial<ConfigImport> = {}): ConfigImport => ({
  id: IMP,
  packageId: 'cpk_0123456789ABCDEFGHJKMNPQRS',
  packageVersion: 7,
  producedAt: '2026-11-26T06:00:00.000Z',
  producedBy: 'usr_staging',
  release: 'r-100',
  environment: 'staging',
  kinds: ['custom_field', 'setting'],
  sha256: 'f'.repeat(64),
  status: 'open',
  importedBy: 'usr_other',
  importedAt: '2026-11-27T06:00:00.000Z',
  activatedBy: null,
  activatedAt: null,
  closedBy: null,
  closedAt: null,
  entries: [entry()],
  ...over,
});
const accepted = (over: Partial<ImportEntry> = {}) =>
  entry({ decision: 'accepted', draft: { id: CFI, status: 'draft' }, ...over });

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
const file = (text: string) => new File([text], 'pkg.json', { type: 'application/json' });

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  permissions.list = MANAGER;
  me.userId = 'usr_me';
});

describe('the rules', () => {
  it('names a compared item and its origin in words, without build names or the default scope', () => {
    expect(lib.entryName({ kind: 'setting', key: 'brand.names.product@default' })).toEqual({
      kind: 'Setting',
      key: 'brand.names.product',
    });
    expect(lib.entryName({ kind: 'custom_field', key: 'enquiries.budget' }).kind).toBe(
      'Custom field',
    );
    const report = (release: string) => ({
      package: { environment: 'staging', release },
      here: { environment: 'production' },
    });
    expect(lib.compareOrigin(report('local') as never)).toBe(
      'From the staging platform, to this one (production)',
    );
    expect(lib.compareOrigin(report('2026.11.2') as never)).toBe(
      'From the staging platform, release 2026.11.2, to this one (production)',
    );
  });

  it('says each item’s decision and what its draft became', () => {
    expect(lib.decisionText(entry())).toBe('Not decided');
    expect(lib.decisionText(entry({ decision: 'excluded' }))).toBe('Excluded');
    expect(lib.decisionText(accepted())).toBe('Accepted as a draft');
    expect(lib.decisionText(accepted({ draft: { id: CFI, status: 'active' } }))).toBe(
      'Accepted, active',
    );
    expect(lib.CHANGE.conflict.tone).toBe('danger');
    expect(lib.IMPORT_STATE.open.text).toMatch(/Open/);
  });

  it('lets a second admin activate a two-person import, never its importer', () => {
    const imp = imported({ entries: [accepted({ twoPerson: true })] });
    expect(lib.twoPersonItems(imp)).toHaveLength(1);
    expect(lib.importMoves(imp, staff())).toMatchObject({
      decide: true,
      activate: true,
      activateBlocked: null,
      discard: true,
      preview: true,
    });
    const own = lib.importMoves({ ...imp, importedBy: 'usr_me' }, staff());
    expect(own.activate).toBe(false);
    expect(own.activateBlocked).toMatch(/second person/);
    const noActivate = lib.importMoves(imp, {
      userId: 'usr_me',
      permissions: ['customise:read', 'customise:manage'],
    });
    expect(noActivate.activateBlocked).toMatch(/may activate configuration/);
    // One person may activate an import holding no two-person item, its importer too.
    const single = imported({ importedBy: 'usr_me', entries: [accepted()] });
    expect(lib.importMoves(single, staff()).activate).toBe(true);
  });

  it('activates nothing unaccepted or closed, and lets a reader only read', () => {
    expect(lib.importMoves(imported(), staff())).toMatchObject({
      activate: false,
      activateBlocked: 'Accept at least one item to activate.',
      preview: false,
    });
    expect(lib.importMoves(imported({ status: 'activated' }), staff())).toEqual({
      decide: false,
      activate: false,
      activateBlocked: null,
      discard: false,
      preview: false,
    });
    expect(
      lib.importMoves(imported({ entries: [accepted()] }), {
        userId: 'usr_me',
        permissions: ['customise:read'],
      }),
    ).toMatchObject({ decide: false, activate: false, discard: false, preview: true });
  });

  it('names only the accepted drafts for a preview, at most twenty', () => {
    const many = Array.from({ length: 21 }, (_, i) =>
      accepted({ id: String(i + 1), draft: { id: CFI, status: 'draft' } }),
    );
    expect(
      lib.previewDrafts(
        imported({
          entries: [accepted(), entry(), accepted({ draft: { id: CFV, status: 'draft' } })],
        }),
      ),
    ).toEqual([CFI, CFV]);
    expect(lib.importMoves(imported({ entries: many }), staff()).preview).toBe(false);
  });

  it('puts a value in a line, reads the export’s form and names the file safely', () => {
    expect(lib.valueText('Budget')).toBe('“Budget”');
    expect(lib.valueText(undefined)).toBe('(none)');
    expect(lib.valueText({ a: 1 })).toBe('{"a":1}');
    expect(lib.valueText('x'.repeat(200)).length).toBe(158);
    const params = new URLSearchParams(
      'kind=custom_field&kind=setting&kind=Bad!&kind=setting&includeEnvironment=yes',
    );
    expect(lib.exportQuery(params)).toEqual({
      kinds: 'custom_field,setting',
      includeEnvironment: 'true',
    });
    expect(lib.exportQuery(new URLSearchParams('kind=../x'))).toBeNull();
    expect(lib.fileNameOf('config-cpk_1.json', new Date('2026-11-27T00:00:00Z'))).toBe(
      'config-cpk_1.json',
    );
    expect(lib.fileNameOf('a"; evil.json', new Date('2026-11-27T00:00:00Z'))).toBe(
      'config-package-2026-11-27.json',
    );
  });

  it('says core-api’s refusals in the console’s own codes', () => {
    const refusal = (code: string, problems?: string[]) => ({
      error: { code, message: 'x', ...(problems ? { details: { problems } } : {}) },
    });
    expect(lib.packageError(refusal('PACKAGE_INVALID'))).toBe('cpk_invalid');
    expect(lib.packageError(refusal('SECOND_PERSON_REQUIRED'))).toBe('cpk_second_person');
    expect(lib.packageError(refusal('PREVIEW_REQUIRED'))).toBe('PREVIEW_REQUIRED');
    expect(lib.packageProblems(refusal('PACKAGE_REFUSED', ['secret at items[0]', 'x']), 1)).toEqual(
      ['secret at items[0]'],
    );
    expect(lib.packageProblems(undefined)).toEqual([]);
    expect(
      lib.driftCounts({
        entries: [{ change: 'new' }, { change: 'new' }, { change: 'conflict' }] as never,
      }),
    ).toEqual({
      new: 2,
      changed: 0,
      conflict: 1,
      unchanged: 0,
    });
  });
});

describe('the actions', () => {
  it('compares a file and stores nothing; imports one and opens its page', async () => {
    const report = { package: {}, here: {}, entries: [], onlyHere: [], byHand: 0 };
    api.POST.mockResolvedValueOnce({ data: report });
    const compared = await actions.importPackage(null, form({ intent: 'compare' }) as never);
    expect(compared).toEqual({ error: 'cpk_file' });
    const f = new FormData();
    f.append('intent', 'compare');
    f.append('file', file('{"format":"x"}'));
    expect(await actions.importPackage(null, f)).toEqual({ report });
    expect(api.POST).toHaveBeenCalledWith('/admin/customise/packages/compare', {
      body: { content: '{"format":"x"}' },
    });
    const g = new FormData();
    g.append('intent', 'import');
    g.append('file', file('{}{}'));
    api.POST.mockResolvedValueOnce({ data: { id: IMP } });
    expect(await redirectOf(actions.importPackage(null, g))).toBe(
      `redirect:/settings/packages/${IMP}?notice=cpk_imported`,
    );
    api.POST.mockResolvedValueOnce({
      error: { error: { code: 'PACKAGE_REFUSED', details: { problems: ['secret at items[0]'] } } },
    });
    expect(await actions.importPackage(null, g)).toEqual({
      error: 'cpk_refused',
      problems: ['secret at items[0]'],
    });
    api.POST.mockRejectedValueOnce(new Error('down'));
    expect(await actions.importPackage(null, g)).toEqual({ error: 'settings_unavailable' });
  });

  it('lets a reader compare but not import', async () => {
    permissions.list = ['customise:read'];
    const g = new FormData();
    g.append('intent', 'import');
    g.append('file', file('{}'));
    expect(await actions.importPackage(null, g)).toEqual({ error: 'cpk_forbidden' });
    expect(api.POST).not.toHaveBeenCalled();
  });

  it('accepts a conflict only with the box ticked, and excludes', async () => {
    api.POST.mockResolvedValue({ data: imported() });
    expect(
      await redirectOf(
        actions.decideEntry(
          form({ id: IMP, entryId: '3', decision: 'accept', confirmConflict: 'yes' }),
        ),
      ),
    ).toBe(`redirect:/settings/packages/${IMP}?notice=cpk_accepted#entry-3`);
    expect(api.POST).toHaveBeenLastCalledWith(
      '/admin/customise/packages/{id}/entries/{entryId}/accept',
      { params: { path: { id: IMP, entryId: '3' } }, body: { confirmConflict: true } },
    );
    await redirectOf(actions.decideEntry(form({ id: IMP, entryId: '3', decision: 'exclude' })));
    expect(api.POST).toHaveBeenLastCalledWith(
      '/admin/customise/packages/{id}/entries/{entryId}/exclude',
      { params: { path: { id: IMP, entryId: '3' } } },
    );
    api.POST.mockResolvedValue({ error: { error: { code: 'PACKAGE_CONFLICT' } } });
    expect(
      await redirectOf(actions.decideEntry(form({ id: IMP, entryId: '3', decision: 'accept' }))),
    ).toBe(`redirect:/settings/packages/${IMP}?error=cpk_conflict#entry-3`);
    expect(
      await redirectOf(actions.decideEntry(form({ id: IMP, entryId: '0', decision: 'accept' }))),
    ).toBe(`redirect:/settings/packages/${IMP}?error=form`);
    expect(await redirectOf(actions.decideEntry(form({ id: 'cpi_bad' })))).toBe(
      'redirect:/settings/packages?error=form',
    );
  });

  it('activates or discards, and says a second person is needed', async () => {
    api.POST.mockResolvedValue({ data: imported() });
    expect(await redirectOf(actions.packageStep(form({ id: IMP, step: 'activate' })))).toBe(
      `redirect:/settings/packages/${IMP}?notice=cpk_activated`,
    );
    expect(api.POST).toHaveBeenLastCalledWith('/admin/customise/packages/{id}/activate', {
      params: { path: { id: IMP } },
    });
    expect(await redirectOf(actions.packageStep(form({ id: IMP, step: 'discard' })))).toBe(
      `redirect:/settings/packages/${IMP}?notice=cpk_discarded`,
    );
    api.POST.mockResolvedValue({ error: { error: { code: 'SECOND_PERSON_REQUIRED' } } });
    expect(await redirectOf(actions.packageStep(form({ id: IMP, step: 'activate' })))).toBe(
      `redirect:/settings/packages/${IMP}?error=cpk_second_person`,
    );
    expect(await redirectOf(actions.packageStep(form({ id: IMP, step: 'delete' })))).toBe(
      `redirect:/settings/packages/${IMP}?error=form`,
    );
  });

  it('previews the accepted drafts together and opens the preview', async () => {
    api.GET.mockResolvedValue({
      data: imported({
        entries: [accepted(), accepted({ id: '2', draft: { id: CFV, status: 'draft' } })],
      }),
    });
    api.POST.mockResolvedValue({ data: { id: 'cpv_0123456789ABCDEFGHJKMNPQRS' } });
    expect(await redirectOf(actions.previewImport(form({ id: IMP })))).toBe(
      `redirect:/settings/previews/cpv_0123456789ABCDEFGHJKMNPQRS?notice=preview_made&returnTo=%2Fsettings%2Fpackages%2F${IMP}`,
    );
    expect(api.POST).toHaveBeenCalledWith('/admin/customise/previews', {
      body: { settings: [CFV], items: [CFI] },
    });
    api.GET.mockResolvedValue({ data: imported() });
    expect(await redirectOf(actions.previewImport(form({ id: IMP })))).toBe(
      `redirect:/settings/packages/${IMP}?error=form`,
    );
    permissions.list = [];
    expect(await redirectOf(actions.previewImport(form({ id: IMP })))).toBe(
      `redirect:/settings/packages/${IMP}?error=preview_forbidden`,
    );
  });
});

describe('the pages and the download', () => {
  it('lists the imports with export and import for a manager', async () => {
    api.GET.mockImplementation(async (path: string) =>
      path === '/admin/customise/kinds'
        ? {
            data: {
              kinds: [
                { kind: 'custom_field', label: 'Custom fields', statutory: false },
                { kind: 'withholding_head', label: 'Withholding heads', statutory: true },
              ],
            },
          }
        : { data: { imports: [imported()] } },
    );
    const html = renderToStaticMarkup(
      await ListPage({ searchParams: Promise.resolve({ dialog: 'export' }) }),
    );
    expect(html).toContain(`href="/settings/packages/${IMP}"`);
    expect(html).toContain('Compare or import');
    expect(html).toContain('value="custom_field"');
    expect(html).toContain('value="setting"');
    expect(html).not.toContain('value="withholding_head"');
    expect(html).toContain('action="/api/customise/packages/export"');
  });

  it('shows an import’s items, their differences and the steps', async () => {
    api.GET.mockResolvedValue({
      data: imported({
        entries: [
          accepted({ twoPerson: true }),
          entry({ id: '2', change: 'conflict', reason: 'Changed here by usr_x' }),
          entry({ id: '3', change: 'new', problems: ['kind not in this release'], local: null }),
        ],
      }),
    });
    const html = renderToStaticMarkup(
      await ImportPage({ params: Promise.resolve({ id: IMP }), searchParams: Promise.resolve({}) }),
    );
    expect(html).toContain('Second person');
    expect(html).toContain('“Budget” → “Your budget”');
    expect(html).toContain('Replace the change made here');
    expect(html).toContain('kind not in this release');
    expect(html).toContain('Preview the 1 accepted draft');
    expect(html).toContain('Activate…');
    expect(html).toContain('Discard the import…');
  });

  it('tells the importer a second person activates, and is not found for a bad id', async () => {
    me.userId = 'usr_other';
    api.GET.mockResolvedValue({ data: imported({ entries: [accepted({ twoPerson: true })] }) });
    const html = renderToStaticMarkup(
      await ImportPage({ params: Promise.resolve({ id: IMP }), searchParams: Promise.resolve({}) }),
    );
    expect(html).not.toContain('Activate…');
    expect(html).toContain('not you who imported it');
    await expect(
      ImportPage({ params: Promise.resolve({ id: 'cpi_bad' }), searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('not found');
  });

  it('downloads the file exactly as core-api wrote it', async () => {
    api.GET.mockResolvedValue({
      data: { fileName: 'config-cpk_1.json', sha256: 'x', content: '{"format":1}', left: [] },
    });
    const res = await download(
      new NextRequest('https://ops.example/api/customise/packages/export?kind=custom_field'),
    );
    expect(api.GET).toHaveBeenCalledWith('/admin/customise/packages/export', {
      params: { query: { kinds: 'custom_field', includeEnvironment: 'false' } },
    });
    expect(await res.text()).toBe('{"format":1}');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="config-cpk_1.json"');
    const none = await download(
      new NextRequest('https://ops.example/api/customise/packages/export'),
    );
    expect(none.headers.get('location')).toMatch(/^https:\/\/ops\.example\/.*error=cpk_kinds/);
    permissions.list = ['config:read'];
    expect(
      (await download(new NextRequest('https://ops.example/api/customise/packages/export'))).status,
    ).toBe(403);
    permissions.list = [];
    const out = await download(
      new NextRequest('https://ops.example/api/customise/packages/export'),
    );
    expect(out.headers.get('location')).toBe('https://ops.example/login');
  });
});
