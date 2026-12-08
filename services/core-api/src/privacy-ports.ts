// What the privacy module reaches (docs/design/data-rights.md §6): every core-api module's own
// personal-data part, the services' parts through their clients, and Media for the bundle. Wired
// in app.ts and server.ts, so the privacy module imports no other module.
import type { Principal } from '@platform/authz';
import type {
  ErasureBlocker,
  ErasureOutcome,
  PersonalDataExport,
} from '@platform/contracts/data-rights';
import { createSealer } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { aftersalesPersonalData } from './modules/aftersales';
import { crmPersonalData } from './modules/crm';
import { financingPersonalData } from './modules/financing';
import { growthPersonalData } from './modules/growth';
import { mediaPersonalData, type MediaService, type MediaStore } from './modules/media';
import { networkPersonalData } from './modules/network';
import { pricingPersonalData } from './modules/pricing';
import { type BundlePort, type PersonalDataPart, privacyRules } from './modules/privacy';
import { reviewsPersonalData } from './modules/reviews';
import { schedulingPersonalData } from './modules/scheduling';
import { supportPersonalData } from './modules/support';
import { MATERIALS, PROJECTS } from './editions/load';

/**
 * Every core-api module that holds a person's data, each reading only its own tables (§6). Order
 * matters only for erasure; Media goes last of them, after the modules that point at its files.
 * Each product's parts come from its builder in every edition of a build that holds it, so a
 * request still finds rows made under an earlier edition (editions.md E2); a product cut has none.
 */
export function corePersonalDataParts(deps: {
  db: Db;
  clock: Clock;
  store: MediaStore;
  crm: { dataKey: string };
}): PersonalDataPart[] {
  const base = { db: deps.db, clock: deps.clock };
  const goods = MATERIALS.builder?.personalData(base);
  const work = PROJECTS.builder?.personalData(base);
  const part = (found: PersonalDataPart | undefined) => (found ? [found] : []);
  return [
    ...part(work?.projects),
    ...part(goods?.commerce),
    // Shipments of the person's orders and returns, which Commerce names (Logistics knows none).
    ...part(goods?.logistics),
    supportPersonalData(base),
    reviewsPersonalData(base),
    ...part(work?.feedback),
    // Applications to a lending partner, held as consent records (working-capital-credit.md).
    financingPersonalData(base),
    aftersalesPersonalData(base),
    // Enquiries about partners' offerings and their bookings (adaptability.md §5.2).
    ...part(work?.enquiries),
    ...part(goods?.boards),
    ...part(goods?.rooms),
    // What they asked Ops to add to the catalogue, in their own words (buyer-extras.md DL11).
    ...part(goods?.catalogue),
    growthPersonalData(base),
    crmPersonalData({ ...base, sealer: createSealer(deps.crm.dataKey) }),
    pricingPersonalData(base),
    networkPersonalData(base),
    schedulingPersonalData(base),
    // A customer's design engagements, briefs and decisions (design-architecture.md §7).
    ...part(work?.design),
    // A renter's equipment hires: their site address and words; the deposit kept (equipment-rental.md).
    // Before Media: the records point at photos whose files are the recorder's, erased with Media's part.
    ...part(goods?.rentals),
    // The papers a customer added to their project's permits (permits.md §7, TX-02).
    ...part(work?.permits),
    mediaPersonalData({ ...base, store: deps.store }),
  ];
}

/** What a generated client's call resolves to. */
interface Answer<T> {
  data?: T | undefined;
  response: Response;
}

/** A failed call as the privacy module records it: a code, never the body (I7). */
function unwrap<T>(name: string, answer: Answer<T>): T {
  if (answer.data !== undefined) return answer.data;
  const code = `${name.replace(/[^a-z]/gi, '_').toUpperCase()}_HTTP_${answer.response.status}`;
  throw Object.assign(new Error(`${name} answered HTTP ${answer.response.status}`), { code });
}

/** A service's part (§4.2) through its client's three internal routes. */
export function remotePart(
  name: string,
  calls: {
    export(userId: string): Promise<Answer<PersonalDataExport>>;
    blockers(userId: string): Promise<Answer<{ blockers: ErasureBlocker[] }>>;
    erase(userId: string, requestId: string): Promise<Answer<ErasureOutcome>>;
  },
): PersonalDataPart {
  return {
    name,
    export: async (userId) => unwrap(name, await calls.export(userId)).records,
    blockers: async (userId) => unwrap(name, await calls.blockers(userId)).blockers,
    async erase(userId, context) {
      const { deleted, detached, held } = unwrap(
        name,
        await calls.erase(userId, context.requestId),
      );
      return { deleted, detached, held };
    },
  };
}

/** Media stages the parts, makes the bundle and signs the owner's link (§2, I3). */
export function bundlePort(media: MediaService, clock: Clock): BundlePort {
  return {
    stage: (requestId, part, body) => media.stageExportPart(requestId, part, body),
    async request(input, requestId, tx) {
      const row = await media.requestBundle({ ...input, requestedBy: 'system' }, requestId, tx);
      return row.id;
    },
    state: (mediaId) => media.bundleState(mediaId),
    async link(principal: Principal, mediaId: string) {
      const { url } = await media.read(principal, mediaId);
      if (!url) throw new AppError('DATA_EXPORT_NOT_READY', 409, 'Your download is not ready yet.');
      return {
        url,
        expiresAt: new Date(clock.now().getTime() + privacyRules.LINK_TTL_SECONDS * 1000),
      };
    },
    discard: (keys) => media.discardStaged(keys),
  };
}
