// A party submitted for review on its behalf, a category activated or archived, and an anchor
// seller's range loaded (network.md §3, catalogue.md §3, §4 D16; ops-projects-catalogue.md, FS-05):
// the range file read, the results summed, the parts as they render, and the actions as the staff
// member, refusing staff without the permission first. Session and core-api faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = { GET: vi.fn(), POST: vi.fn() };
const viewer = {
  permissions: ['network:read', 'network:manage', 'catalogue:read', 'catalogue:manage'],
};
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  notFound: () => {
    throw new Error('not found');
  },
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('../src/lib/server', () => ({
  coreApi: () => api,
  requireStaff: async () => ({
    token: 't',
    userId: 'u',
    displayName: null,
    roles: [],
    permissions: viewer.permissions,
  }),
  can: (staff: { permissions: string[] }, p: string) => staff.permissions.includes(p),
}));

const range = await import('../src/lib/range-import');
const { submitParty } = await import('../src/app/(shell)/queues/network/[orgId]/submit-action');
const { SubmitCard } = await import('../src/app/(shell)/queues/network/[orgId]/submit-card');
const { setCategoryStatus } =
  await import('../src/app/(shell)/catalogue/categories/[id]/status-action');
const statusParts = await import('../src/app/(shell)/catalogue/categories/[id]/status-actions');
const { importRange } = await import('../src/app/(shell)/catalogue/import/actions');

const ORG = 'org_01J9Z8Y7X6W5V4T3S2R1Q0P9N8';
const CAT = 'cat_01J9Z8Y7X6W5V4T3S2R1Q0P9N8';
const form = (values: Record<string, string | File>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
};
const ok = <T,>(data: T) => ({ data, error: undefined, response: { status: 200 } });
const refused = (code: string) => ({
  data: undefined,
  error: { error: { code } },
  response: { status: 409 },
});
const caught = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (error) {
    return (error as Error).message;
  }
  return 'no redirect';
};
const file = (text: string) => new File([text], 'range.json', { type: 'application/json' });
const product = (slug: string) => ({
  categoryId: CAT,
  slug,
  title: 'Vitrified tile',
  hsn: '6907',
  variants: [],
});

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  viewer.permissions = ['network:read', 'network:manage', 'catalogue:read', 'catalogue:manage'];
});

describe('submitting a party for review', () => {
  it('says who may not approve it, and submits as the staff member', async () => {
    expect(renderToStaticMarkup(<SubmitCard orgId={ORG} />)).toContain('cannot approve it');
    api.POST.mockResolvedValue(ok({}));
    expect(await caught(submitParty(form({ orgId: ORG })))).toBe(
      `redirect:/queues/network/${ORG}?notice=party_submitted#submit`,
    );
    expect(api.POST).toHaveBeenCalledWith('/admin/network/parties/{orgId}/submit', {
      params: { path: { orgId: ORG } },
    });
    api.POST.mockResolvedValue(refused('APPLICATION_INCOMPLETE'));
    expect(await caught(submitParty(form({ orgId: ORG })))).toContain(
      'error=APPLICATION_INCOMPLETE',
    );
  });

  it('refuses staff who only read before calling core-api', async () => {
    viewer.permissions = ['network:read'];
    expect(await caught(submitParty(form({ orgId: ORG })))).toContain('error=network_forbidden');
    expect(api.POST).not.toHaveBeenCalled();
  });
});

describe('a category’s state', () => {
  it('activates at once and archives only after the dialog', async () => {
    const archived = renderToStaticMarkup(
      <statusParts.StatusButton
        categoryId={CAT}
        status="archived"
        archiveHref="/x?dialog=archive"
      />,
    );
    expect(archived).toContain('Activate');
    const active = renderToStaticMarkup(
      <statusParts.StatusButton categoryId={CAT} status="active" archiveHref="/x?dialog=archive" />,
    );
    expect(active).toContain('dialog=archive');
    expect(
      renderToStaticMarkup(
        <statusParts.ArchiveDialog categoryId={CAT} name="Tiles" closeHref="/x" />,
      ),
    ).toContain('It can be activated again');
  });

  it('moves it as the staff member and says core-api’s refusal', async () => {
    api.POST.mockResolvedValue(ok({}));
    expect(await caught(setCategoryStatus(form({ categoryId: CAT, status: 'archived' })))).toBe(
      `redirect:/catalogue/categories/${CAT}?notice=category_archived`,
    );
    api.POST.mockResolvedValue(refused('CATEGORY_IN_USE'));
    expect(
      await caught(setCategoryStatus(form({ categoryId: CAT, status: 'archived' }))),
    ).toContain('error=CATEGORY_IN_USE');
    expect(await caught(setCategoryStatus(form({ categoryId: CAT, status: 'gone' })))).toContain(
      'error=form',
    );
    viewer.permissions = ['catalogue:read'];
    api.POST.mockReset();
    expect(await caught(setCategoryStatus(form({ categoryId: CAT, status: 'active' })))).toContain(
      'error=catalogue_forbidden',
    );
    expect(api.POST).not.toHaveBeenCalled();
  });
});

describe('loading a range', () => {
  it('reads a list or { products }, 1 to 200, each with a slug', () => {
    expect(range.readRange('[')).toEqual({ ok: false, error: 'range_json' });
    expect(range.readRange('{"items": []}')).toEqual({ ok: false, error: 'range_shape' });
    expect(range.readRange('[]')).toEqual({ ok: false, error: 'range_count' });
    expect(range.readRange('[{"title": "no slug"}]')).toEqual({ ok: false, error: 'range_shape' });
    expect(range.readRange(JSON.stringify({ products: [product('a')] }))).toMatchObject({
      ok: true,
    });
    expect(
      range.readRange(JSON.stringify(Array.from({ length: 201 }, (_, i) => product(`p${i}`)))),
    ).toEqual({
      ok: false,
      error: 'range_count',
    });
    expect(
      range.tally([
        { outcome: 'create' },
        { outcome: 'updated' },
        { outcome: 'failed' },
        { outcome: 'created' },
      ]),
    ).toEqual({ created: 2, updated: 1, failed: 1 });
  });

  it('checks only, then imports, as the staff member', async () => {
    const results = [{ slug: 'a', outcome: 'create', productId: null, problems: [], error: null }];
    api.POST.mockResolvedValue(ok({ results }));
    const text = JSON.stringify([product('a')]);
    expect(await importRange(null, form({ file: file(text), mode: 'check' }))).toEqual({
      kind: 'done',
      dryRun: true,
      results,
    });
    expect(api.POST).toHaveBeenLastCalledWith('/admin/catalogue/import', {
      body: { dryRun: true, products: [product('a')] },
    });
    await importRange(null, form({ file: file(text), mode: 'import' }));
    expect(api.POST).toHaveBeenLastCalledWith('/admin/catalogue/import', {
      body: { dryRun: false, products: [product('a')] },
    });
  });

  it('refuses a bad file or staff who only read, before calling core-api', async () => {
    expect(await importRange(null, form({ file: file('nope'), mode: 'check' }))).toEqual({
      kind: 'refused',
      error: 'range_json',
    });
    viewer.permissions = ['catalogue:read'];
    expect(await importRange(null, form({ file: file('[]'), mode: 'import' }))).toEqual({
      kind: 'refused',
      error: 'catalogue_forbidden',
    });
    expect(api.POST).not.toHaveBeenCalled();
  });
});
