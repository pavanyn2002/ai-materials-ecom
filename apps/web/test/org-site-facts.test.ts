// A business's site details (supplier-fulfilment.md F1, a business's site; ops-order-operations.md,
// FS-01): the page's link, a refusal as the page's code, and the save acting for the business: the
// form read as a person's own is, core-api's business route called, and the page back with a code.
import { beforeEach, describe, expect, it, vi } from 'vitest';

class Redirect extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}

const put = vi.fn();
const acting = { value: { id: 'x', role: 'owner' } as { id: string; role: string } | null };
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Redirect(url);
  },
}));
vi.mock('../src/lib/account/session', () => ({
  requireCustomer: async () => ({ token: 'token' }),
  coreApi: () => ({ PUT: put }),
}));
vi.mock('../src/app/account/(signed-in)/boqs/org', () => ({
  boqOrgsOf: async () => ({ orgs: [], acting: acting.value }),
}));

const { orgSiteFactsHref, siteFactsError } = await import('../src/lib/account/fulfilment');
const { saveOrgSiteFacts } =
  await import('../src/app/account/(signed-in)/purchases/sites/[addressId]/actions');

const ORG = 'org_01M4T000000000000000000001';
const ADR = 'adr_01M4T000000000000000000001';
const PAGE = `/account/purchases/sites/${ADR}?for=${ORG}`;

const form = (values: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
};
const SITE = {
  orgId: ORG,
  addressId: ADR,
  unloadingBy: 'buyer',
  floor: '3',
  lift: 'goods',
  largestVehicle: 'pickup_truck',
  hoursFrom: '08:00',
  hoursTo: '18:00',
  instructions: 'Gate 2, unload by the tower crane',
  version: '1',
};

async function redirected(f: FormData): Promise<string> {
  try {
    await saveOrgSiteFacts(f);
  } catch (error) {
    if (error instanceof Redirect) return error.url;
    throw error;
  }
  throw new Error('expected a redirect');
}

describe('a business’s site details', () => {
  beforeEach(() => {
    put.mockReset();
    acting.value = { id: ORG, role: 'owner' };
  });

  it('links to the page for the business, and reads a refusal as the page’s code', () => {
    expect(orgSiteFactsHref(ORG, ADR)).toBe(PAGE);
    expect(siteFactsError('SITE_FACTS_CHANGED')).toBe('changed');
    expect(siteFactsError('SITE_FACTS_INVALID')).toBe('invalid');
    expect(siteFactsError('FORBIDDEN')).toBe('failed');
  });

  it('saves them for the business and comes back saved', async () => {
    put.mockResolvedValue({ data: { facts: {} }, error: undefined });
    expect(await redirected(form(SITE))).toBe(`${PAGE}&notice=saved`);
    expect(put).toHaveBeenCalledWith('/v1/orgs/{orgId}/addresses/{addressId}/site-facts', {
      params: { path: { orgId: ORG, addressId: ADR } },
      body: {
        unloadingBy: 'buyer',
        floor: 3,
        lift: 'goods',
        largestVehicle: 'pickup_truck',
        hoursFrom: '08:00',
        hoursTo: '18:00',
        instructions: 'Gate 2, unload by the tower crane',
        version: 1,
      },
    });
  });

  it('comes back with the refusal, a bad form, or leaves for a business not theirs', async () => {
    put.mockResolvedValue({ data: undefined, error: { error: { code: 'SITE_FACTS_CHANGED' } } });
    expect(await redirected(form(SITE))).toBe(`${PAGE}&error=changed`);
    expect(await redirected(form({ ...SITE, hoursTo: '' }))).toBe(`${PAGE}&error=invalid`);
    expect(await redirected(form({ ...SITE, orgId: 'nope' }))).toBe('/account/boqs');
    acting.value = null;
    expect(await redirected(form(SITE))).toBe('/account/boqs');
    expect(put).toHaveBeenCalledTimes(1);
  });
});
