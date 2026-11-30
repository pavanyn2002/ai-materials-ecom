// A buying organisation's procurement contexts (docs/design/purchasing.md P2; plan TD-02, the
// TD-01 audit §4.2): the sites and jobs it buys for, opened, renamed and closed by members who
// prepare its purchases, each change audited. A context for a job names the business's contracted
// project; a standalone one names none, so buying for a site never needs a fake project. A closed
// context keeps what was bought for it and takes nothing new. Its site is one of the business's
// own addresses in Identity (P6, TD-04): a checkout for the context delivers there.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, count, desc, eq, sql } from 'drizzle-orm';
import type { CommercePorts, SiteAddress } from './ports';
import {
  commerceProcurementContexts,
  type ProcurementContext,
  type ProcurementContextStatus,
} from './schema-procurement';
import { orderStore, type Actor } from './store';

/** P2: the open contexts a business keeps at once; closing one makes room. */
export const MAX_OPEN_CONTEXTS = 200;
/** P2: the contexts a list shows, open first; a business with more closes old ones. */
export const CONTEXTS_LISTED = 500;
export const MAX_CONTEXT_NAME = 80;

export interface NewContext {
  name: string;
  /** The business's contracted project it buys for; none for a standalone site. */
  projectId?: string | undefined;
  /** P6: the site, one of the business's own addresses. */
  siteAddressId?: string | undefined;
}

export interface ContextChange {
  name?: string | undefined;
  status?: ProcurementContextStatus | undefined;
  /** P6: the site, one of the business's own addresses; null takes it away. */
  siteAddressId?: string | null | undefined;
}

/** P6: an open site with the address a checkout for it delivers to. */
export interface ContextSite {
  context: ProcurementContext;
  address: SiteAddress;
}

const t = commerceProcurementContexts;
const notFound = () => new AppError('NOT_FOUND', 404, 'No such site.');
const invalid = (message: string) => new AppError('CONTEXT_INVALID', 422, message);
const nameTaken = () =>
  new AppError('CONTEXT_NAME_TAKEN', 409, 'The business has an open site by that name already.');
const noSiteAddress = () =>
  new AppError('SITE_ADDRESS_REQUIRED', 422, 'Give this site one of the business’s addresses.');
const isUniqueViolation = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';
const target = (id: string) => ({ type: 'procurement_context', id });

function nameOf(given: string): string {
  const name = given.trim();
  if (name.length < 1 || name.length > MAX_CONTEXT_NAME) {
    throw invalid(`Name the site in 1 to ${MAX_CONTEXT_NAME} characters.`);
  }
  return name;
}

/** One business's contexts opened and reopened in turn, so the limit holds. */
async function roomFor(tx: Tx, orgId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`commerce.pcx:${orgId}`}))`);
  const [held] = await tx
    .select({ n: count() })
    .from(t)
    .where(and(eq(t.buyerOrgId, orgId), eq(t.status, 'open')));
  if ((held?.n ?? 0) >= MAX_OPEN_CONTEXTS) {
    throw new AppError(
      'CONTEXT_LIMIT',
      409,
      `Keep at most ${MAX_OPEN_CONTEXTS} open sites; close one that is finished.`,
    );
  }
}

/** A unique name clash (two open sites by one name) as the buyer's 409. */
async function namedOnce<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken();
    throw error;
  }
}

export function createProcurementContexts(deps: { db: Db; clock: Clock; ports: CommercePorts }) {
  const { db, clock, ports } = deps;
  const { audit } = orderStore(db, clock);

  /** P2: a job's context names the business's own contracted project. */
  async function assertJob(orgId: string, projectId: string): Promise<void> {
    const project = await ports.project(projectId);
    if (!project || project.vendorOrgId !== orgId || project.status !== 'contracted') {
      throw invalid('Choose a job your business is contracted for.');
    }
  }

  /** P6: the business's own address by id; undefined when it is not the business's (or gone). */
  async function addressOf(orgId: string, addressId: string): Promise<SiteAddress | undefined> {
    if (!ports.orgAddresses) {
      throw new AppError('ADDRESS_LOOKUP_UNAVAILABLE', 503, 'Addresses are unavailable.');
    }
    const [address] = await ports.orgAddresses(orgId, [addressId]);
    return address;
  }

  /** P6: a site's address is the business's own, asked of Identity before any transaction. */
  async function assertAddress(orgId: string, addressId: string): Promise<void> {
    if (!(await addressOf(orgId, addressId))) {
      throw invalid('Choose one of the business’s own addresses for the site.');
    }
  }

  /** The business's own open context (422 otherwise, as the buyer chose it). */
  async function openOf(orgId: string, id: string): Promise<ProcurementContext> {
    const [row] = await db
      .select()
      .from(t)
      .where(and(eq(t.id, id), eq(t.buyerOrgId, orgId)));
    if (!row || row.status !== 'open') throw invalid('Choose an open site of the business.');
    return row;
  }

  async function open(orgId: string, input: NewContext, actor: Actor) {
    const name = nameOf(input.name);
    if (input.projectId !== undefined) await assertJob(orgId, input.projectId);
    if (input.siteAddressId !== undefined) await assertAddress(orgId, input.siteAddressId);
    return namedOnce(() =>
      db.transaction(async (tx) => {
        await roomFor(tx, orgId);
        const now = clock.now();
        const [row] = await tx
          .insert(t)
          .values({
            id: newId('pcx'),
            buyerOrgId: orgId,
            name,
            kind: input.projectId === undefined ? 'standalone' : 'project',
            projectId: input.projectId ?? null,
            status: 'open',
            siteAddressId: input.siteAddressId ?? null,
            createdBy: actor.id,
            version: 1,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        await audit(tx, actor, 'commerce.procurement_context.opened', target(row!.id), {
          kind: row!.kind,
          projectId: row!.projectId,
          hasSite: row!.siteAddressId !== null,
        });
        return row!;
      }),
    );
  }

  async function change(orgId: string, id: string, input: ContextChange, actor: Actor) {
    const name = input.name === undefined ? undefined : nameOf(input.name);
    const site = input.siteAddressId;
    if (name === undefined && input.status === undefined && site === undefined) {
      throw invalid('Rename the site, give it an address, or close or reopen it.');
    }
    if (typeof site === 'string') await assertAddress(orgId, site);
    return namedOnce(() =>
      db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(t)
          .where(and(eq(t.id, id), eq(t.buyerOrgId, orgId)))
          .for('update');
        if (!current) throw notFound();
        if (input.status === 'open' && current.status === 'closed') await roomFor(tx, orgId);
        const [row] = await tx
          .update(t)
          .set({
            ...(name === undefined ? {} : { name }),
            ...(input.status === undefined ? {} : { status: input.status }),
            ...(site === undefined ? {} : { siteAddressId: site }),
            version: current.version + 1,
            updatedAt: clock.now(),
          })
          .where(eq(t.id, id))
          .returning();
        await audit(tx, actor, 'commerce.procurement_context.changed', target(id), {
          renamed: name !== undefined && name !== current.name,
          from: current.status,
          to: row!.status,
          siteChanged: site !== undefined && site !== current.siteAddressId,
          hasSite: row!.siteAddressId !== null,
        });
        return row!;
      }),
    );
  }

  return {
    open,
    change,

    /** P2: the business's contexts, open ones first, newest first within each. */
    list: (orgId: string) =>
      db
        .select()
        .from(t)
        .where(eq(t.buyerOrgId, orgId))
        .orderBy(desc(sql`${t.status} = 'open'`), desc(t.createdAt), asc(t.id))
        .limit(CONTEXTS_LISTED),

    /**
     * B11: the context a business's BOQ is made for: the business's own and open (422 otherwise,
     * as the buyer chose it).
     */
    openOf,

    /**
     * P6: the business's open site with the address a checkout for it delivers to. 422
     * `CONTEXT_INVALID` when it is not the business's open site; 422 `SITE_ADDRESS_REQUIRED` when
     * it has no address, or the one it had is no longer the business's.
     */
    async siteOf(orgId: string, id: string): Promise<ContextSite> {
      const context = await openOf(orgId, id);
      if (context.siteAddressId === null) throw noSiteAddress();
      const address = await addressOf(orgId, context.siteAddressId);
      if (!address) throw noSiteAddress();
      return { context, address };
    },

    /**
     * P6: where the business's site is now (its address's city and PIN code), for pricing what is
     * saved for it; null while it has no address, or it is not the business's.
     */
    async placeOf(orgId: string, id: string): Promise<{ city: string; pincode: string } | null> {
      const [row] = await db
        .select()
        .from(t)
        .where(and(eq(t.id, id), eq(t.buyerOrgId, orgId)));
      if (!row || row.siteAddressId === null || !ports.orgAddresses) return null;
      const address = await addressOf(orgId, row.siteAddressId);
      return address ? { city: address.city, pincode: address.pincode } : null;
    },
  };
}

export type ProcurementContexts = ReturnType<typeof createProcurementContexts>;
