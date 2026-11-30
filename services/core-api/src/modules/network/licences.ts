// Service-line licences (docs/design/service-licences.md; plan TC-06): a business keeps its
// licences and registrations here (one per kind, and per state for a kind held per state), Ops
// verify or reject each, and other modules ask which vendors lack what a service requires before
// inviting them (Projects), giving them a quick job, or letting them publish an offering
// (Enquiries). The kinds and requirements are settings (licence-settings.ts); the rules are pure
// (licence-rules.ts).
import { AppError, newId } from '@platform/kernel';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { gstStates, PLACE_KINDS } from '../pricing';
import {
  licenceDay,
  licenceProblems,
  missingKinds,
  refusedKinds,
  type HeldLicence,
  type LicenceInput,
  type LicenceKind,
} from './licence-rules';
import { LICENCE_KINDS, LICENCES_ENFORCED, licenceTermsAt } from './licence-settings';
import { networkLicences } from './schema';
import { partyNotFound, type Actor, type Store, type Tx } from './store';

export type LicenceRow = typeof networkLicences.$inferSelect;

/** What Network asks of Catalogue and Media for licences (wired in network-wiring.ts). */
export interface LicencePorts {
  /** Catalogue: the active services done by any of these trades, for a vendor's own view. */
  servicesFor(trades: readonly string[]): Promise<{ code: string; name: string }[]>;
  /** Media: which of these ids are the organisation's own live `kyc_document` files. */
  kycDocuments(orgId: string, ids: readonly string[]): Promise<Set<string>>;
}

/** Without Catalogue and Media: no service is listed and no copy can be attached. */
export const noLicencePorts: LicencePorts = {
  servicesFor: async () => [],
  kycDocuments: async () => new Set(),
};

/** A service's kinds a business still lacks, as its owner and Ops see them (SL8). */
export interface ServiceLicencesMissing {
  serviceCode: string;
  serviceName: string;
  kinds: string[];
}

const toHeld = (row: LicenceRow): HeldLicence => ({
  kind: row.kind,
  stateCode: row.stateCode,
  validUntil: row.validUntil,
  status: row.status,
});

const licenceNotFound = () => new AppError('NOT_FOUND', 404, 'No such licence.');

export function createLicences(store: Store, ports: LicencePorts) {
  const { db, clock, settings } = store;

  const kindsNow = (): readonly LicenceKind[] =>
    settings.at(LICENCE_KINDS, clock.now()) as unknown as readonly LicenceKind[];

  async function rowsOf(orgIds: readonly string[]): Promise<LicenceRow[]> {
    if (orgIds.length === 0) return [];
    return db
      .select()
      .from(networkLicences)
      .where(inArray(networkLicences.orgId, [...orgIds]))
      .orderBy(asc(networkLicences.kind), asc(networkLicences.stateCode));
  }

  /**
   * SL8: for each service the business's trades do, the kinds it requires that the business does
   * not hold in force yet (a per-state kind of any state counts here: no site is known). Shown
   * whether or not enforcement is on; submission is never blocked by it.
   */
  async function missingFor(
    trades: readonly string[],
    rows: readonly LicenceRow[],
  ): Promise<ServiceLicencesMissing[]> {
    if (trades.length === 0) return [];
    const now = clock.now();
    const today = licenceDay(now);
    const held = rows.map(toHeld);
    const services = await ports.servicesFor(trades);
    return services.flatMap((service) => {
      const kinds = missingKinds(licenceTermsAt(settings, service.code, now), held, 'any', today);
      return kinds.length > 0
        ? [{ serviceCode: service.code, serviceName: service.name, kinds }]
        : [];
    });
  }

  /** The licence of this kind and state, under the party's lock. */
  async function existing(tx: Tx, orgId: string, kind: string, stateCode: string | null) {
    const [row] = await tx
      .select()
      .from(networkLicences)
      .where(
        and(
          eq(networkLicences.orgId, orgId),
          eq(networkLicences.kind, kind),
          stateCode === null
            ? isNull(networkLicences.stateCode)
            : eq(networkLicences.stateCode, stateCode),
        ),
      )
      .for('update');
    return row;
  }

  /**
   * SL5: of `orgIds`, those that lack a licence `serviceCode` requires for the site, with the
   * kinds each lacks. `site` is the site's two-digit GST state code (null when unknown), or a
   * function giving it, asked only when a required kind is held per state. None while enforcement
   * is off or the service requires nothing.
   */
  async function licencesMissing(
    serviceCode: string,
    site: string | null | (() => Promise<string | null>),
    orgIds: readonly string[],
  ): Promise<Map<string, string[]>> {
    const now = clock.now();
    const terms = licenceTermsAt(settings, serviceCode, now);
    const out = new Map<string, string[]>();
    if (!terms.enforced || terms.required.length === 0 || orgIds.length === 0) return out;
    const perState = terms.kinds.some((k) => k.perState && terms.required.includes(k.code));
    const stateCode = typeof site === 'function' ? (perState ? await site() : null) : site;
    const today = licenceDay(now);
    const byOrg = new Map<string, HeldLicence[]>();
    for (const row of await rowsOf(orgIds)) {
      byOrg.set(row.orgId, [...(byOrg.get(row.orgId) ?? []), toHeld(row)]);
    }
    for (const orgId of new Set(orgIds)) {
      const kinds = refusedKinds(terms, byOrg.get(orgId) ?? [], stateCode, today);
      if (kinds.length > 0) out.set(orgId, kinds);
    }
    return out;
  }

  return {
    licencesMissing,

    /** SL5: refuses (`VENDOR_LICENCE_MISSING`) unless the vendor holds what the service needs. */
    async assertLicensed(
      serviceCode: string,
      site: string | null | (() => Promise<string | null>),
      orgId: string,
    ) {
      const missing = await licencesMissing(serviceCode, site, [orgId]);
      if (missing.size > 0) throw licenceMissing(missing);
    },

    /** A business's licences, the kinds in force, and what its services still need (SL8). */
    async licences(orgId: string) {
      const party = await store.find(orgId);
      if (!party) throw partyNotFound();
      const rows = await rowsOf([orgId]);
      return {
        kinds: kindsNow(),
        enforced: settings.at(LICENCES_ENFORCED, clock.now()),
        licences: rows,
        missing: await missingFor(party.trades, rows),
      };
    },

    /**
     * SL6: the business sends a licence (its owner, in Pro). The kind is one offered, a per-state
     * kind names its state, a kind that expires carries its last day, and a copy is the business's
     * own KYC document. It replaces the one of the same kind and state and goes back to Ops for
     * review; sending the same details again changes nothing.
     */
    async saveLicence(orgId: string, input: LicenceInput, actor: Actor): Promise<LicenceRow> {
      const now = clock.now();
      const states = gstStates(settings, now);
      const known = (code: string) => /^\d{2}$/.test(code) && states.inUse(code, PLACE_KINDS);
      const problems = licenceProblems(kindsNow(), input, licenceDay(now), known);
      if (problems.length > 0) {
        const [[code, message]] = problems as [[string, string]];
        throw new AppError(code, 422, message, { problems: problems.map(([c]) => c) });
      }
      const mediaId = input.mediaId ?? null;
      if (mediaId && !(await ports.kycDocuments(orgId, [mediaId])).has(mediaId)) {
        throw new AppError(
          'DOCUMENT_INVALID',
          422,
          'Upload the licence’s copy for your business first.',
        );
      }
      const values = {
        number: input.number.trim(),
        validUntil: input.validUntil ?? null,
        mediaId,
      };
      const stateCode = input.stateCode ?? null;
      return db.transaction(async (tx) => {
        await store.lock(tx, orgId);
        const before = await existing(tx, orgId, input.kind, stateCode);
        // A rejected licence may be sent again as it is: Ops look at it once more.
        if (
          before &&
          before.status !== 'rejected' &&
          before.number === values.number &&
          before.validUntil === values.validUntil &&
          before.mediaId === values.mediaId
        ) {
          return before;
        }
        const review = {
          status: 'submitted' as const,
          reviewNote: null,
          reviewedBy: null,
          reviewedAt: null,
        };
        const [row] = before
          ? await tx
              .update(networkLicences)
              .set({ ...values, ...review, updatedAt: now })
              .where(eq(networkLicences.id, before.id))
              .returning()
          : await tx
              .insert(networkLicences)
              .values({
                id: newId('nlc'),
                orgId,
                kind: input.kind,
                stateCode,
                ...values,
                ...review,
                createdBy: actor.id ?? actor.type,
                createdAt: now,
                updatedAt: now,
              })
              .returning();
        const saved = row as LicenceRow;
        // The number is the business's own; whether one changed is enough here.
        await store.audit(
          tx,
          actor,
          'network.licence.submitted',
          { type: 'network_party', id: orgId },
          {
            id: saved.id,
            kind: saved.kind,
            stateCode: saved.stateCode,
            validUntil: saved.validUntil,
            mediaGiven: saved.mediaId !== null,
            replaced: before ? before.status : null,
          },
        );
        return saved;
      });
    },

    /**
     * SL6: Ops verify a submitted licence against its copy and the registrar's record, or reject
     * it with a note (the business sees it and sends it again). One past its last day is not
     * verified. Repeating the decision made changes nothing.
     */
    async reviewLicence(
      id: string,
      decision: 'verify' | 'reject',
      note: string | null,
      actor: Actor,
    ): Promise<LicenceRow> {
      const to = decision === 'verify' ? 'verified' : 'rejected';
      if (to === 'rejected' && !note) {
        throw new AppError('NOTE_REQUIRED', 422, 'Say why the licence is rejected.');
      }
      const now = clock.now();
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(networkLicences)
          .where(eq(networkLicences.id, id))
          .for('update');
        if (!row) throw licenceNotFound();
        if (row.status === to) return row;
        if (row.status !== 'submitted') {
          throw new AppError(
            'LICENCE_NOT_SUBMITTED',
            409,
            'This licence was already reviewed; the business sends it again to change it.',
          );
        }
        if (to === 'verified' && row.validUntil !== null && row.validUntil < licenceDay(now)) {
          throw new AppError('LICENCE_EXPIRED', 409, 'This licence has run out.');
        }
        const [updated] = await tx
          .update(networkLicences)
          .set({
            status: to,
            reviewNote: note,
            reviewedBy: actor.id ?? actor.type,
            reviewedAt: now,
            updatedAt: now,
          })
          .where(eq(networkLicences.id, id))
          .returning();
        await store.audit(
          tx,
          actor,
          'network.licence.reviewed',
          { type: 'network_party', id: row.orgId },
          { id, kind: row.kind, stateCode: row.stateCode, to, noteLength: note?.length ?? null },
        );
        return updated as LicenceRow;
      });
    },

    /** Ops' view of one business: its licences and what its services still need (SL8). */
    async partyLicences(orgId: string, trades: readonly string[]) {
      const rows = await rowsOf([orgId]);
      return { licences: rows, missing: await missingFor(trades, rows) };
    },
  };
}

/** SL5: the refusal other modules throw for vendors without a required licence. */
export const licenceMissing = (missing: ReadonlyMap<string, readonly string[]>) =>
  new AppError(
    'VENDOR_LICENCE_MISSING',
    422,
    'A vendor does not hold, verified and in force, a licence this service requires.',
    {
      vendors: [...missing.keys()],
      kinds: [...new Set([...missing.values()].flat())],
    },
  );
