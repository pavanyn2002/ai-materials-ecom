// Addresses for users and organisations (identity.md §2). Archived, never deleted: orders and
// projects will reference them. A new state is one in use in `tax.gst.states` as last read from
// core-api (adaptability.md §4.1; the shipped snapshot until then): a territory added from a date
// is accepted from then, and a code the list retires stays on the addresses that have it.
import {
  gstStateList,
  gstStatesOf,
  PLACE_KINDS,
  type GstStateList,
} from '@platform/contracts/gst-states';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { normaliseContact } from './contact';
import { addresses } from './db/schema';
import { shippedIdentitySettings, type IdentitySettings } from './settings';

/** A state's code as addresses keep it (ISO 3166-2:IN); which codes are in use is the list's. */
export const STATE_CODE = /^[A-Z]{2}$/;

const text = (max: number) => z.string().trim().min(1).max(max);

export const AddressInput = z.object({
  label: text(40),
  line1: text(200),
  line2: text(200).optional(),
  landmark: text(120).optional(),
  city: text(80),
  stateCode: z.string().regex(STATE_CODE, 'two capital letters, e.g. KA'),
  pincode: z.string().regex(/^[1-9]\d{5}$/, 'six digits, not starting with 0'),
  latitude: z
    .string()
    .regex(/^-?\d{1,2}\.\d{1,8}$/)
    .optional(),
  longitude: z
    .string()
    .regex(/^-?\d{1,3}\.\d{1,8}$/)
    .optional(),
  contactName: text(80).optional(),
  contactPhone: z.string().max(20).optional(),
  floorNote: text(200).optional(),
  isDefault: z.boolean().default(false),
});
export type AddressInput = z.infer<typeof AddressInput>;
export const AddressPatch = AddressInput.partial();

export interface Owner {
  kind: 'user' | 'org';
  id: string;
}

const ownedBy = (owner: Owner) =>
  and(
    eq(addresses.ownerKind, owner.kind),
    eq(addresses.ownerId, owner.id),
    eq(addresses.status, 'active'),
  );

function normalisePhone(phone: string | undefined): string | undefined {
  if (phone === undefined) return undefined;
  const normalised = normaliseContact('phone', phone);
  if (!normalised) throw new AppError('CONTACT_INVALID', 400, 'The contact phone is not valid.');
  return normalised;
}

const stateRefused = (stateCode: string) =>
  new AppError('STATE_UNKNOWN', 400, `${stateCode} is not a state or union territory in use.`, {
    stateCode,
  });

export function createAddressService({
  db,
  clock,
  settings = shippedIdentitySettings,
}: {
  db: Db;
  clock: Clock;
  settings?: Pick<IdentitySettings, 'listAt'> | undefined;
}) {
  /** The list in force now: core-api's last answer, else the shipped snapshot. */
  async function states(): Promise<GstStateList> {
    const value = await settings.listAt('tax.gst.states', clock.now());
    return gstStateList(gstStatesOf(value) ?? undefined);
  }

  /** A new address's state is in use; a stored address keeps the one it has. */
  async function assertStateInUse(stateCode: string, stored?: string) {
    if (stateCode === stored) return;
    if (!(await states()).inUse(stateCode, PLACE_KINDS)) throw stateRefused(stateCode);
  }

  async function clearDefault(tx: Tx, owner: Owner) {
    await tx.update(addresses).set({ isDefault: false }).where(ownedBy(owner));
  }

  async function audit(tx: Tx, actorId: string, action: string, id: string, requestId?: string) {
    await writeAudit(
      tx,
      {
        actor: { type: 'user', id: actorId },
        action,
        aggregate: { type: 'address', id },
        ...(requestId ? { requestId } : {}),
      },
      clock,
    );
  }

  return {
    list: (owner: Owner) =>
      db
        .select()
        .from(addresses)
        .where(ownedBy(owner))
        .orderBy(desc(addresses.isDefault), asc(addresses.createdAt)),

    /** Active addresses among `ids` that belong to `owner`; others are left out (projects.md §6). */
    resolve: (owner: Owner, ids: readonly string[]) =>
      ids.length === 0
        ? Promise.resolve([])
        : db
            .select()
            .from(addresses)
            .where(and(ownedBy(owner), inArray(addresses.id, [...ids]))),

    async create(owner: Owner, input: AddressInput, actor: { userId: string; requestId?: string }) {
      await assertStateInUse(input.stateCode);
      const now = clock.now();
      const contactPhone = normalisePhone(input.contactPhone);
      return db.transaction(async (tx) => {
        if (input.isDefault) await clearDefault(tx, owner);
        const [row] = await tx
          .insert(addresses)
          .values({
            ...input,
            contactPhone: contactPhone ?? null,
            id: newId('adr'),
            ownerKind: owner.kind,
            ownerId: owner.id,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        await audit(tx, actor.userId, 'address.created', row?.id as string, actor.requestId);
        return row as typeof addresses.$inferSelect;
      });
    },

    async update(
      owner: Owner,
      id: string,
      patch: z.infer<typeof AddressPatch>,
      actor: { userId: string; requestId?: string },
    ) {
      const contactPhone = normalisePhone(patch.contactPhone);
      return db.transaction(async (tx) => {
        if (patch.stateCode !== undefined) {
          const [stored] = await tx
            .select({ stateCode: addresses.stateCode })
            .from(addresses)
            .where(and(eq(addresses.id, id), ownedBy(owner)));
          if (!stored) throw new AppError('NOT_FOUND', 404, 'Address not found.');
          await assertStateInUse(patch.stateCode, stored.stateCode);
        }
        if (patch.isDefault) await clearDefault(tx, owner);
        const [row] = await tx
          .update(addresses)
          .set({
            ...patch,
            ...(contactPhone ? { contactPhone } : {}),
            updatedAt: clock.now(),
          })
          .where(and(eq(addresses.id, id), ownedBy(owner)))
          .returning();
        if (!row) throw new AppError('NOT_FOUND', 404, 'Address not found.');
        await audit(tx, actor.userId, 'address.updated', id, actor.requestId);
        return row;
      });
    },

    async archive(owner: Owner, id: string, actor: { userId: string; requestId?: string }) {
      await db.transaction(async (tx) => {
        const [row] = await tx
          .update(addresses)
          .set({ status: 'archived', isDefault: false, updatedAt: clock.now() })
          .where(and(eq(addresses.id, id), ownedBy(owner)))
          .returning({ id: addresses.id });
        if (!row) throw new AppError('NOT_FOUND', 404, 'Address not found.');
        await audit(tx, actor.userId, 'address.archived', id, actor.requestId);
      });
    },
  };
}

export type AddressService = ReturnType<typeof createAddressService>;
