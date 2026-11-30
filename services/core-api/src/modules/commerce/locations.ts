// Sellers' locations (docs/design/offers.md §2, §3, Q2): a warehouse or pickup point with a code
// the file sync uses and a city that is its service area. The seller or Ops opens, changes,
// closes and reopens them; every change is audited (O9).
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { gstStates, PLACE_KINDS } from '../pricing';
import type { SettingsReader } from '../settings';
import { LOCATION, LOCATION_CODE, PINCODE, type LocationStatus } from './offer-rules';
import type { CommercePorts } from './ports';
import { commerceLocations, commercePriceItems, type Location } from './schema';
import { offerChanges } from './offer-events';
import { priceStateOf, recordOfferPrice } from './offer-prices';
import { orderStore, type Actor } from './store';

export interface LocationInput {
  code: string;
  name: string;
  line1: string;
  line2?: string | null | undefined;
  city: string;
  stateCode: string;
  pincode: string;
  /** Who the carrier asks for at a pickup (marketplace-orders.md Q13). */
  pickupContact?: PickupContact | null | undefined;
}

export interface PickupContact {
  name: string;
  phone: string;
}

export interface LocationChange {
  name?: string | undefined;
  line1?: string | undefined;
  line2?: string | null | undefined;
  pincode?: string | undefined;
  pickupContact?: PickupContact | null | undefined;
  status?: LocationStatus | undefined;
}

const contactColumns = (contact: PickupContact | null) => ({
  contactName: contact?.name.trim() ?? null,
  contactPhone: contact?.phone ?? null,
});

const notFound = () => new AppError('LOCATION_NOT_FOUND', 404, 'No such location.');
const isUniqueViolation = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';

export function createLocations(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  settings: SettingsReader;
}) {
  const { db, clock, ports, settings } = deps;
  const { audit } = orderStore(db, clock);
  const changed = offerChanges(deps);

  /** Offers and locations are for sellers in Network (any status: eligibility is the buy box's). */
  async function requireSeller(sellerOrgId: string): Promise<void> {
    const seller = await ports.seller(sellerOrgId);
    if (seller?.kind !== 'seller') {
      throw new AppError('NOT_A_SELLER', 422, 'Offers are for sellers in Network.');
    }
  }

  async function ofSeller(sellerOrgId: string, id: string): Promise<Location> {
    const [row] = await db
      .select()
      .from(commerceLocations)
      .where(and(eq(commerceLocations.id, id), eq(commerceLocations.sellerOrgId, sellerOrgId)));
    if (!row) throw notFound();
    return row;
  }

  return {
    requireSeller,
    ofSeller,

    /** These locations, by id; unknown ids are left out. */
    async byIds(ids: readonly string[]): Promise<Map<string, Location>> {
      if (ids.length === 0) return new Map();
      const rows = await db
        .select()
        .from(commerceLocations)
        .where(inArray(commerceLocations.id, [...new Set(ids)]));
      return new Map(rows.map((r) => [r.id, r]));
    },

    list: (sellerOrgId: string): Promise<Location[]> =>
      db
        .select()
        .from(commerceLocations)
        .where(eq(commerceLocations.sellerOrgId, sellerOrgId))
        .orderBy(asc(commerceLocations.code))
        .limit(500),

    async create(sellerOrgId: string, input: LocationInput, actor: Actor): Promise<Location> {
      await requireSeller(sellerOrgId);
      const code = input.code.trim().toUpperCase();
      if (!LOCATION_CODE.test(code) || !PINCODE.test(input.pincode)) {
        throw new AppError(
          'LOCATION_INVALID',
          422,
          'A code is 1 to 20 capital letters, digits or hyphens; a PIN code is 6 digits.',
        );
      }
      // A new location names a state in use (adaptability.md §4.1); stored ones keep theirs.
      if (!gstStates(settings).inUse(input.stateCode, PLACE_KINDS)) {
        throw new AppError('STATE_UNKNOWN', 422, 'The state is not an Indian state code.');
      }
      const now = clock.now();
      try {
        return await db.transaction(async (tx) => {
          const [row] = await tx
            .insert(commerceLocations)
            .values({
              id: newId('slo'),
              sellerOrgId,
              code,
              name: input.name.trim(),
              line1: input.line1.trim(),
              line2: input.line2?.trim() || null,
              city: input.city.trim(),
              stateCode: input.stateCode,
              pincode: input.pincode,
              ...contactColumns(input.pickupContact ?? null),
              status: 'active',
              updatedBy: actor.id,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(
            tx,
            actor,
            'commerce.location.created',
            { type: 'location', id: row!.id },
            { sellerOrgId, code, city: row!.city, pincode: row!.pincode },
          );
          return row!;
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError('LOCATION_CODE_TAKEN', 409, `This seller already has ${code}.`);
        }
        throw error;
      }
    },

    /** The name, address lines, PIN code and status; the code and city stay (O1). */
    async update(
      sellerOrgId: string,
      id: string,
      change: LocationChange,
      actor: Actor,
    ): Promise<Location> {
      await ofSeller(sellerOrgId, id);
      if (change.pincode !== undefined && !PINCODE.test(change.pincode)) {
        throw new AppError('LOCATION_INVALID', 422, 'A PIN code is 6 digits.');
      }
      return db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(commerceLocations)
          .where(eq(commerceLocations.id, id))
          .for('update');
        if (change.status && change.status !== current!.status) {
          LOCATION.assert(current!.status, change.status);
        }
        const set = {
          ...(change.name !== undefined ? { name: change.name.trim() } : {}),
          ...(change.line1 !== undefined ? { line1: change.line1.trim() } : {}),
          ...(change.line2 !== undefined ? { line2: change.line2?.trim() || null } : {}),
          ...(change.pincode !== undefined ? { pincode: change.pincode } : {}),
          ...(change.pickupContact !== undefined ? contactColumns(change.pickupContact) : {}),
          ...(change.status !== undefined ? { status: change.status } : {}),
        };
        const [row] = await tx
          .update(commerceLocations)
          .set({ ...set, updatedBy: actor.id, updatedAt: clock.now() })
          .where(eq(commerceLocations.id, id))
          .returning();
        // A location closing or reopening changes its offers' listings (storefront-gaps.md §3).
        if (change.status && change.status !== current!.status) {
          const offers = await tx
            .select()
            .from(commercePriceItems)
            .where(eq(commercePriceItems.locationId, id));
          await changed(
            tx,
            offers.map((o) => o.variantId),
          );
          // CP6 (consumer-protection-2026.md): closed, its offers' prices are ones nobody can buy
          // at; reopened, those still active may be again.
          for (const offer of offers) {
            await recordOfferPrice(tx, offer.id, priceStateOf(offer, row!), row!.updatedAt);
          }
        }
        const action =
          change.status && change.status !== current!.status
            ? change.status === 'closed'
              ? 'commerce.location.closed'
              : 'commerce.location.reopened'
            : 'commerce.location.updated';
        // The pickup contact is a person's name and number: the audit says only that it changed.
        const {
          contactName: _name,
          contactPhone: _phone,
          ...logged
        } = set as typeof set & {
          contactName?: unknown;
          contactPhone?: unknown;
        };
        await audit(
          tx,
          actor,
          action,
          { type: 'location', id },
          {
            sellerOrgId,
            ...logged,
            ...(change.pickupContact !== undefined ? { pickupContactChanged: true } : {}),
          },
        );
        return row!;
      });
    },
  };
}

export type Locations = ReturnType<typeof createLocations>;
