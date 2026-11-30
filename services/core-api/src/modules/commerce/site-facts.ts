// A site's own logistics facts (docs/design/supplier-fulfilment.md F1; plan TD-09): who
// unloads, the floor and lift, the largest vehicle that reaches it, its delivery hours and
// instructions, kept by the site's address in Identity: a person's own, or a business's (set by
// its members who prepare purchases). Read when a consignment to the site is quoted; a placed
// order keeps the facts it was quoted for. No contact is kept here: that stays with the checkout.
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { eq, inArray } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import { siteFactsOf, type SiteFacts, type SiteFactsInput } from './fulfilment-rules';
import { SITE_FLOORS, SITE_INSTRUCTIONS } from './fulfilment-settings';
import type { CommercePorts } from './ports';
import { commerceSiteFacts, type SiteFactsRow } from './schema-fulfilment';
import { orderStore, type Actor } from './store';

/** Whose address it is: the signed-in person's own, or a business's. */
export type SiteOwner = { kind: 'user'; id: string } | { kind: 'org'; id: string };

const notFound = () => new AppError('NOT_FOUND', 404, 'No such address.');
const stale = () =>
  new AppError('SITE_FACTS_CHANGED', 409, 'The site’s facts changed; read them again.');

export const factsOfRow = (row: SiteFactsRow): SiteFacts => ({
  unloadingBy: row.unloadingBy,
  floor: row.floor,
  lift: row.lift,
  largestVehicle: row.largestVehicle,
  hoursFrom: row.hoursFrom,
  hoursTo: row.hoursTo,
  instructions: row.instructions,
});

export function createSiteFacts(deps: {
  db: Db;
  clock: Clock;
  ports: Pick<CommercePorts, 'addresses' | 'orgAddresses'>;
  settings: SettingsReader;
}) {
  const { db, clock, ports, settings } = deps;
  const { audit } = orderStore(db, clock);
  const t = commerceSiteFacts;

  /** The address is the owner's own in Identity now, or it looks absent. */
  async function assertOwns(owner: SiteOwner, addressId: string) {
    if (owner.kind === 'org' && !ports.orgAddresses) {
      throw new AppError('ADDRESS_LOOKUP_UNAVAILABLE', 503, 'Addresses are unavailable.');
    }
    const found =
      owner.kind === 'org'
        ? await ports.orgAddresses!(owner.id, [addressId])
        : await ports.addresses(owner.id, [addressId]);
    if (found.length === 0) throw notFound();
  }

  return {
    /**
     * F2: the facts a consignment to this address is quoted for; null when the site has none.
     * The caller has checked the address is the buyer's to deliver to.
     */
    async forSite(addressId: string): Promise<SiteFacts | null> {
      const [row] = await db.select().from(t).where(eq(t.addressId, addressId));
      return row ? factsOfRow(row) : null;
    },

    /** Which of these addresses have facts (the address book's marks). */
    async stated(addressIds: readonly string[]): Promise<Set<string>> {
      if (addressIds.length === 0) return new Set();
      const rows = await db
        .select({ addressId: t.addressId })
        .from(t)
        .where(inArray(t.addressId, [...new Set(addressIds)]));
      return new Set(rows.map((r) => r.addressId));
    },

    /** F1: the owner's site's facts; null when it has none. Another's address is 404. */
    async get(owner: SiteOwner, addressId: string): Promise<SiteFactsRow | null> {
      await assertOwns(owner, addressId);
      const [row] = await db.select().from(t).where(eq(t.addressId, addressId));
      // An address that changed hands keeps nothing of its last owner's.
      return row && row.ownerKind === owner.kind && row.ownerId === owner.id ? row : null;
    },

    /**
     * F1: set or replace the site's facts. `version` is the one read (0 when it had none): a
     * change made meanwhile is 409 `SITE_FACTS_CHANGED`. 422 `SITE_FACTS_INVALID`. Audited.
     */
    async set(
      owner: SiteOwner,
      addressId: string,
      input: SiteFactsInput & { version: number },
      actor: Actor,
    ): Promise<SiteFactsRow> {
      await assertOwns(owner, addressId);
      const facts = siteFactsOf(input, {
        maxFloor: settings.at(SITE_FLOORS),
        maxInstructions: settings.at(SITE_INSTRUCTIONS),
      });
      return db.transaction(async (tx) => {
        const [current] = await tx.select().from(t).where(eq(t.addressId, addressId)).for('update');
        const mine = current && current.ownerKind === owner.kind && current.ownerId === owner.id;
        // Another owner's leftovers count as none: the new owner starts at version 0.
        if ((mine ? current.version : 0) !== input.version) throw stale();
        const now = clock.now();
        const values = {
          ...facts,
          ownerKind: owner.kind,
          ownerId: owner.id,
          version: (mine ? current.version : 0) + 1,
          updatedBy: actor.id,
          updatedAt: now,
        };
        const [row] = current
          ? await tx.update(t).set(values).where(eq(t.addressId, addressId)).returning()
          : await tx
              .insert(t)
              .values({ addressId, ...values, createdAt: now })
              // Two first saves at once: the second is told to read again.
              .onConflictDoNothing()
              .returning();
        if (!row) throw stale();
        await audit(
          tx,
          actor,
          'commerce.site_facts.set',
          { type: 'site_facts', id: addressId },
          // The facts are not personal; the instructions are the buyer's words, so only their length.
          {
            ownerKind: owner.kind,
            unloadingBy: facts.unloadingBy,
            floor: facts.floor,
            lift: facts.lift,
            largestVehicle: facts.largestVehicle,
            hours: facts.hoursFrom ? `${facts.hoursFrom}-${facts.hoursTo}` : null,
            instructionsLength: facts.instructions?.length ?? 0,
            version: row.version,
          },
        );
        return row;
      });
    },
  };
}

export type SiteFactsService = ReturnType<typeof createSiteFacts>;
