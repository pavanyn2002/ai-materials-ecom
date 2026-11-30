// Cities (docs/design/cities.md): the registry, the launch gate and the work staff in a city act
// on. Wired by the composition root (app.ts, R3-41); moved here from app.ts unchanged.
import { sameCity } from '@platform/contracts/cities';
import type { ZodApp } from '@platform/http';
import type { Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { createCities, type GuardedWork, registerCityRoutes } from './modules/cities';
import { schedulingBookings } from './modules/scheduling';
import type { Wiring } from './module-bag';
import type { CoreModules } from './app';

/**
 * The work Ops act on by id that has a place: each kind's admin routes (cities.md C7), its place
 * read by the module that owns it, and the route's own not-found message. A shipment is where the
 * order it carries is; a return's pickup and its replacement are where the returned order is.
 * Each product reads its own work's places (editions.md §4.2); with a product off, its work has
 * none and stays unguarded (its routes are refused anyway).
 */
export function guardedWork(
  m: Pick<CoreModules, 'materialsLinks' | 'projectsLinks'>,
  db: Db,
): GuardedWork[] {
  const projects = m.projectsLinks.places;
  const commerce = m.materialsLinks.places;
  const shipment = commerce.shipment;
  // Ratings of a project or a quick job (two-way-feedback.md §4) are where their work is.
  const rated = async (id: string, params: Readonly<Record<string, unknown>>) =>
    params.subjectKind === 'project'
      ? projects.project(id)
      : params.subjectKind === 'quick_job'
        ? projects.quickJob(id)
        : null;
  const order = 'No such order.';
  // Enquiries and offerings are where their offering is (adaptability.md §5.2).
  const enquiry = { enquiry: projects.enquiry, offering: projects.offering };
  // A booking is where the project, quick job or enquiry it was made for is (TP-12 review); a
  // booking with no such context (a lead's call) has no place and stays unguarded.
  const booking = async (id: string) => {
    const [row] = await db
      .select({ contextRef: schedulingBookings.contextRef })
      .from(schedulingBookings)
      .where(eq(schedulingBookings.id, id));
    const ref = row?.contextRef ?? '';
    if (ref.startsWith('prj_')) return projects.project(ref);
    if (ref.startsWith('qjb_')) return projects.quickJob(ref);
    if (ref.startsWith('enq_')) return enquiry.enquiry(ref);
    return null;
  };
  return [
    {
      route: '/admin/enquiries/:id',
      param: 'id',
      place: enquiry.enquiry,
      notFound: 'No such enquiry.',
    },
    {
      route: '/admin/enquiry-offerings/:id',
      param: 'id',
      place: enquiry.offering,
      notFound: 'No such offering.',
    },
    {
      route: '/admin/quick-jobs/:id',
      param: 'id',
      place: projects.quickJob,
      notFound: 'No such job.',
    },
    {
      route: '/admin/projects/:id',
      param: 'id',
      place: projects.project,
      notFound: 'No such project.',
    },
    {
      route: '/admin/projects/:projectId',
      param: 'projectId',
      place: projects.project,
      notFound: 'No such project.',
    },
    // A stage document under review is where its project or quick job is (adaptability.md §5.1).
    {
      route: '/admin/stage-documents/:id',
      param: 'id',
      place: projects.stageDocument,
      notFound: 'No such document.',
    },
    { route: '/admin/materials-orders/:id', param: 'id', place: commerce.order, notFound: order },
    // Custom fields' values on a record are where the record is (adaptability.md §6.1).
    ...(
      [
        ['projects', projects.project],
        ['quick_jobs', projects.quickJob],
        ['materials_orders', commerce.order],
        ['enquiries', enquiry.enquiry],
        ['enquiry_offerings', enquiry.offering],
      ] as const
    ).map(([recordType, place]) => ({
      route: `/admin/custom-fields/${recordType}/:id`,
      param: 'id',
      place,
      notFound: 'No such record.',
    })),
    { route: '/admin/seller-orders/:id', param: 'id', place: commerce.order, notFound: order },
    { route: '/admin/checkouts/:id', param: 'id', place: commerce.checkout, notFound: order },
    { route: '/admin/rfqs/:id', param: 'id', place: commerce.rfq, notFound: 'No such RFQ.' },
    {
      route: '/admin/logistics/shipments/:id',
      param: 'id',
      place: shipment,
      notFound: 'No such shipment.',
    },
    {
      route: '/admin/scheduling/bookings/:id',
      param: 'id',
      place: booking,
      notFound: 'No such booking.',
    },
    {
      route: '/admin/feedback/:subjectKind/:subjectId',
      param: 'subjectId',
      place: rated,
      notFound: 'Nothing to rate here.',
    },
  ];
}

/** What citiesCore adds to the module bag. */
export interface CitiesCoreModules {
  cities: ReturnType<typeof createCities>;
  takesWork: (place: {
    city: string;
    pincode: string;
  }) => ReturnType<ReturnType<typeof createCities>['assertTakesWork']>;
}

export function citiesCore({ deps, m }: Wiring): CitiesCoreModules {
  // Cities (docs/design/cities.md): the registry, and the launch gate on new work (C4).
  const cities = createCities({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    ports: {
      hasPlatformRateCard: async (name) =>
        (await m.rates.cards([{ kind: 'platform', id: '' }])).some(
          (c) => c.card.status === 'active' && c.card.city !== null && sameCity(c.card.city, name),
        ),
      packagesOffered: async (name) => (await m.packages.offered(name)).length,
    },
  });
  const takesWork = (place: { city: string; pincode: string }) => cities.assertTakesWork(place);
  return {
    cities,
    takesWork,
  };
}

export function citiesRoutes(app: ZodApp, { m }: Wiring): void {
  // The city registry (docs/design/cities.md §4).
  registerCityRoutes(app, m.cities);
}
