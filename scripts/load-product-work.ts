// The site-work part of FG-30's fixtures (`pnpm load:setup`, docs/design/security-and-load.md §18):
// a tiling project of its own customer, inspected by Ops, quoted by the demo vendor and accepted, so
// it is contracted with a quote to compare and versions to read; the vendor's switches for
// schedules, permits, labour hiring and equipment hire on, with a schedule, a permit checklist, an
// open labour need and a machine listed for hire. A rerun finds the contracted project, the need
// and the machine again and makes only what is missing.
import { randomUUID } from 'node:crypto';
import type { createCoreApiClient } from '../packages/contracts/src/clients/core-api/index';
import type { createIdentityClient } from '../packages/contracts/src/clients/identity/index';
import { dayFromToday } from './load-product-procurement';
import { check, eventually } from './smoke-kit';

type CoreApi = ReturnType<typeof createCoreApiClient>;
type Identity = ReturnType<typeof createIdentityClient>;

/** The project's request; a rerun finds the contracted project by it. */
const SCOPE = 'Load test (FG-30): retile the lobby floor, about 100 sq ft.';
const MACHINE = 'Load test concrete mixer (FG-30)';
/** A need's site label takes no numbers that look like ids (labour-hiring.md). */
const NEED_SITE = 'Load test lobby works';
/** The smoke run's floor tiling quote template (scripts/smoke.ts). */
const QUOTE_TEMPLATE = 'quote.smoke.floor';
/** The vendor's switches, one-person settings at the vendor's own scope. */
const SWITCHES = [
  'projects.schedule.enabled',
  'permits.checklist.enabled',
  'labour.hiring.enabled',
  'rentals.hire.enabled',
];
/** A 1×1 PNG: enough for a site photo. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export interface WorkFixtures {
  vendorOrgId: string;
  vendorToken: string;
  /** The project's customer, and the contracted project with the vendor's accepted quote. */
  customerToken: string;
  projectId: string;
  /** An open labour need of the vendor's (its candidates are read). */
  needId: string;
  /** The vendor's machine listed for hire (browsed, its availability read, quoted). */
  equipmentId: string;
  /** A labour need as the load test posts it, less its dates (from tomorrow, for a week). */
  need: Omit<ReturnType<typeof needBody>, 'from' | 'to'>;
}

const codeOf = (error: unknown) =>
  (error as { error?: { code?: string } } | undefined)?.error?.code;
const warn = (message: string) => process.stderr.write(`load:setup (product): ${message}\n`);

/** Ops turn a switch on for the vendor (configuration.md: one-person keys are in force at once). */
async function switchOn(staff: CoreApi, key: string, orgId: string): Promise<void> {
  const scope = `party:${orgId}`;
  const history = await staff.GET('/admin/settings/{key}/history', {
    params: { path: { key }, query: { scope } },
  });
  const active = history.data?.values.find((v) => v.status === 'active' && v.scope === scope);
  if (active?.value === true) return;
  const made = await staff.POST('/admin/settings/{key}/values', {
    params: { path: { key } },
    body: { scope, value: true, note: 'Load test (FG-30).' },
  });
  check(made.data, `${key} on for the vendor: ${JSON.stringify(made.error)}`);
  if (made.data.status === 'draft') {
    const activated = await staff.POST('/admin/settings/values/{id}/activate', {
      params: { path: { id: made.data.id } },
    });
    check(activated.data, `${key} activated: ${JSON.stringify(activated.error)}`);
  }
}

/** A site photo uploaded by Ops (media.md: an upload, the bytes, then complete). */
async function photo(staff: CoreApi): Promise<string> {
  const upload = await staff.POST('/v1/media/uploads', {
    body: { purpose: 'site_photo', contentType: 'image/png', sizeBytes: PNG.byteLength },
  });
  check(upload.data, `photo upload: ${JSON.stringify(upload.error)}`);
  const put = await fetch(upload.data.upload.url, {
    method: 'PUT',
    headers: upload.data.upload.headers as Record<string, string>,
    body: PNG,
  });
  check(put.ok, `photo bytes: HTTP ${put.status}`);
  const done = await staff.POST('/v1/media/{mediaId}/complete', {
    params: { path: { mediaId: upload.data.id } },
  });
  check(!done.error, `photo complete: ${JSON.stringify(done.error)}`);
  return upload.data.id;
}

/** A tiling request inspected by Ops with the vendor shortlisted, quoted, released and accepted. */
async function contractedProject(input: {
  staff: CoreApi;
  vendor: CoreApi;
  vendorOrgId: string;
  customer: CoreApi;
  customerIdentity: Identity;
}): Promise<string> {
  const { staff, vendor, vendorOrgId, customer } = input;
  const mine = await customer.GET('/v1/projects');
  check(mine.data, `the customer's projects: ${JSON.stringify(mine.error)}`);
  const found = mine.data.projects.find(
    (p) => p.request.scope === SCOPE && p.status === 'contracted',
  );
  if (found) return found.id;

  const site = await input.customerIdentity.POST('/v1/me/addresses', {
    body: {
      label: 'Load project site (FG-30)',
      line1: '7, 2nd Main, Indiranagar',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560038',
      contactName: 'Load Site Desk',
    },
  });
  check(site.data, `project site: ${JSON.stringify(site.error)}`);
  const made = await customer.POST('/v1/projects', {
    headers: { 'idempotency-key': randomUUID() },
    body: {
      serviceCode: 'tiling',
      addressId: site.data.id,
      request: {
        scope: SCOPE,
        budgetBand: '1l_3l',
        timeline: 'within_1m',
        propertyType: 'apartment',
      },
    },
  });
  check(made.data, `project: ${JSON.stringify(made.error)}`);
  const id = made.data.id;
  const at = { params: { path: { id } } };
  const sitePhotos = [await photo(staff), await photo(staff), await photo(staff)];
  const inspected = await staff.POST('/admin/projects/{id}/inspection', {
    ...at,
    body: {
      answers: {
        site_photos: sitePhotos,
        power_water: true,
        floor_area: 100,
        old_tiles: 'Remove',
        level_ok: true,
      },
    },
  });
  check(inspected.data, `inspection: ${JSON.stringify(inspected.error)}`);
  const matched = await staff.POST('/admin/projects/{id}/match', at);
  check(matched.data, `matching: ${JSON.stringify(matched.error)}`);
  const shortlisted = await staff.POST('/admin/projects/{id}/shortlist', {
    ...at,
    body: { vendorOrgIds: [vendorOrgId], note: 'Load test (FG-30).' },
  });
  check(shortlisted.data, `shortlist: ${JSON.stringify(shortlisted.error)}`);
  const lead = { params: { path: { orgId: vendorOrgId, id } } };
  // Pro's "Accept the lead"; quoting does not wait on it, so a refusal here is not fatal.
  const took = await vendor.POST('/v1/orgs/{orgId}/projects/{id}/accept', lead);
  if (took.error) warn(`the vendor accepting the lead: ${JSON.stringify(took.error)}`);

  const templates = await staff.GET('/v1/platform/templates', { params: { query: {} } });
  const templateId = templates.data?.templates.find((t) => t.key === QUOTE_TEMPLATE)?.id;
  check(templateId, `the smoke run's ${QUOTE_TEMPLATE} template: run \`pnpm smoke\``);
  const quote = await vendor.POST('/v1/orgs/{orgId}/projects/{id}/quotes', {
    ...lead,
    body: { templateId, variables: { city: 'Bengaluru', quantities: { floor_area: '100' } } },
  });
  check(quote.data, `the vendor's quote: ${JSON.stringify(quote.error)}`);
  const queue = await staff.GET('/admin/projects/quotes/review');
  if (queue.data?.quotes.some((q) => q.id === quote.data.id)) {
    const released = await staff.POST('/admin/projects/{id}/quotes/{quoteId}/approve', {
      params: { path: { id, quoteId: quote.data.id } },
    });
    check(released.data, `quote released: ${JSON.stringify(released.error)}`);
  }
  const accepted = await customer.POST('/v1/projects/{id}/quotes/{quoteId}/accept', {
    params: { path: { id, quoteId: quote.data.id } },
    headers: { 'idempotency-key': randomUUID() },
    body: { startDate: dayFromToday(1) },
  });
  check(accepted.data, `quote accepted: ${JSON.stringify(accepted.error)}`);
  return id;
}

/** The project's schedule and permit checklist: the reads' data. Not fatal when refused. */
async function plans(vendor: CoreApi, orgId: string, id: string): Promise<void> {
  const at = { params: { path: { orgId, id } } };
  const schedule = await eventually(
    'the vendor schedule switch',
    async () => {
      const seen = await vendor.GET('/v1/orgs/{orgId}/projects/{id}/schedule', at);
      return seen.data?.enabled ? seen.data : undefined;
    },
    20_000,
  ).catch(() => null);
  if (schedule && !schedule.schedule) {
    const planned = await vendor.PUT('/v1/orgs/{orgId}/projects/{id}/schedule', {
      ...at,
      body: {
        startDate: dayFromToday(1),
        tasks: [
          { code: 'PREP', name: 'Remove the old tiles', durationDays: 2, crewSize: 2 },
          {
            code: 'LAY',
            name: 'Lay the floor tiles',
            durationDays: 3,
            crewSize: 3,
            after: [{ code: 'PREP', lagDays: 0 }],
          },
          {
            code: 'GROUT',
            name: 'Grout and clean',
            durationDays: 1,
            crewSize: 1,
            after: [{ code: 'LAY', lagDays: 1 }],
          },
        ],
      },
    });
    if (planned.error) warn(`the schedule: ${JSON.stringify(planned.error)}`);
  } else if (!schedule) {
    warn('the schedule switch is not in force; schedule reads answer without one');
  }
  const permits = await vendor.GET('/v1/orgs/{orgId}/projects/{id}/permits', at);
  const type = permits.data?.projectTypes[0]?.code;
  if (permits.data && !permits.data.checklist && type) {
    const made = await vendor.POST('/v1/orgs/{orgId}/projects/{id}/permits', {
      ...at,
      body: { projectType: type, referenceDate: dayFromToday(0) },
    });
    if (made.error) warn(`the permit checklist: ${JSON.stringify(made.error)}`);
  } else if (!permits.data) {
    warn(`permits: ${JSON.stringify(permits.error)}`);
  }
}

/** The body of a labour need, the dates from tomorrow (the load test posts the same shape). */
export const needBody = (projectId: string) => ({
  trade: 'tiling',
  minLevel: 'skilled' as const,
  headcount: 2,
  city: 'bengaluru',
  projectId,
  siteLabel: NEED_SITE,
  from: dayFromToday(1),
  to: dayFromToday(7),
  offeredRatePaise: '90000',
  note: 'Load test (FG-30).',
});

/** An open labour need of the vendor's, posted once the hiring switch is in force. */
async function labourNeed(vendor: CoreApi, orgId: string, projectId: string): Promise<string> {
  const at = { params: { path: { orgId } } };
  const listed = await vendor.GET('/v1/orgs/{orgId}/labour/needs', {
    params: { path: { orgId }, query: { status: 'open' } },
  });
  check(listed.data, `labour needs: ${JSON.stringify(listed.error)}`);
  const found = listed.data.needs.find((n) => n.siteLabel === NEED_SITE && n.to >= dayFromToday(1));
  if (found) return found.id;
  return eventually('the labour need posted', async () => {
    const made = await vendor.POST('/v1/orgs/{orgId}/labour/needs', {
      ...at,
      body: needBody(projectId),
    });
    if (made.data) return made.data.id;
    check(codeOf(made.error) === 'LABOUR_OFF', `labour need: ${JSON.stringify(made.error)}`);
    return undefined;
  });
}

/** The vendor's mixer, listed for hire once the hire switch is in force. */
async function machine(vendor: CoreApi, orgId: string): Promise<string> {
  const at = { params: { path: { orgId } } };
  const listed = await vendor.GET('/v1/orgs/{orgId}/rentals/equipment', at);
  check(listed.data, `the vendor's machines: ${JSON.stringify(listed.error)}`);
  let found = listed.data.equipment.find((e) => e.title === MACHINE && e.status !== 'retired');
  if (!found) {
    found = await eventually('the machine added', async () => {
      const made = await vendor.POST('/v1/orgs/{orgId}/rentals/equipment', {
        ...at,
        body: {
          kind: 'mixer',
          title: MACHINE,
          city: 'Bengaluru',
          units: 2,
          rateHourPaise: '40000',
          rateDayPaise: '250000',
          depositPaise: '500000',
          operatorAvailable: false,
          selfPickup: true,
          delivers: false,
        },
      });
      if (made.data) return made.data;
      check(codeOf(made.error) === 'RENTALS_OFF', `machine: ${JSON.stringify(made.error)}`);
      return undefined;
    });
  }
  if (found.status !== 'listed') {
    const status = await vendor.POST('/v1/orgs/{orgId}/rentals/equipment/{id}/status', {
      params: { path: { orgId, id: found.id } },
      body: { status: 'listed' },
    });
    check(status.data, `machine listed: ${JSON.stringify(status.error)}`);
  }
  return found.id;
}

/** Prepares the site-work fixtures: TX's and TP's reads and writes. */
export async function prepareWork(input: {
  identity: (token: string) => Identity;
  coreApi: (token: string) => CoreApi;
  session: (email: string) => Promise<string>;
  staff: CoreApi;
  vendorToken: string;
  vendorOrgId: string;
}): Promise<WorkFixtures> {
  const { staff, vendorOrgId } = input;
  for (const key of SWITCHES) await switchOn(staff, key, vendorOrgId);
  const vendor = input.coreApi(input.vendorToken);
  const customerToken = await input.session('load-product-customer@example.com');
  const projectId = await contractedProject({
    staff,
    vendor,
    vendorOrgId,
    customer: input.coreApi(customerToken),
    customerIdentity: input.identity(customerToken),
  });
  await plans(vendor, vendorOrgId, projectId);
  const needId = await labourNeed(vendor, vendorOrgId, projectId);
  const equipmentId = await machine(vendor, vendorOrgId);
  return {
    vendorOrgId,
    vendorToken: input.vendorToken,
    customerToken,
    projectId,
    needId,
    equipmentId,
    need: (({ from: _from, to: _to, ...rest }) => rest)(needBody(projectId)),
  };
}
