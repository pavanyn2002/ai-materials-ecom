// A seller's POS settings, tablets and number blocks (docs/design/seller-pos.md §2, §3): owners
// set the series and register tablets for a shop; a tablet draws blocks of the seller's numbers
// (U8) and uses them in order; a block closed early voids the numbers it never used (P2).
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, max, sql } from 'drizzle-orm';
import type { Actor, PosPorts } from './ports';
import {
  BLOCK,
  DEFAULT_BLOCK_SIZE,
  DEFAULT_PREFIX,
  DEVICE,
  financialYear,
  MAX_BLOCK_SIZE,
  MAX_OPEN_BLOCKS,
  MIN_BLOCK_SIZE,
  PREFIX,
  voidedFrom,
  type BlockCloseReason,
} from './rules';
import {
  posBills,
  posDevices,
  posNumberBlocks,
  posSettings,
  type PosBlock,
  type PosDevice,
} from './schema';
import { posStore } from './store';

export interface SettingsInput {
  prefix: string;
  upiId: string | null;
  upiName: string | null;
  blockSize: number;
}

const UPI_ID = /^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$/;

/** A block with how far its device got: the highest number synced and how many are in. */
export interface BlockView extends PosBlock {
  highestSynced: number | null;
  synced: number;
}

export function createPosDevices(deps: { db: Db; clock: Clock; ports: PosPorts }) {
  const { db, clock, ports } = deps;
  const store = posStore(db, clock);

  async function settingsOf(sellerOrgId: string, exec: Db | Tx = db): Promise<SettingsInput> {
    const [row] = await exec
      .select()
      .from(posSettings)
      .where(eq(posSettings.sellerOrgId, sellerOrgId));
    return row
      ? { prefix: row.prefix, upiId: row.upiId, upiName: row.upiName, blockSize: row.blockSize }
      : { prefix: DEFAULT_PREFIX, upiId: null, upiName: null, blockSize: DEFAULT_BLOCK_SIZE };
  }

  /** Each block's progress: the highest number synced into it and the count (§4.2, P2). */
  async function withProgress(
    blocks: readonly PosBlock[],
    exec: Db | Tx = db,
  ): Promise<BlockView[]> {
    if (blocks.length === 0) return [];
    const rows = await exec
      .select({
        blockId: posBills.blockId,
        highest: max(posBills.seq),
        synced: sql<number>`count(*)::int`,
      })
      .from(posBills)
      .where(
        inArray(
          posBills.blockId,
          blocks.map((b) => b.id),
        ),
      )
      .groupBy(posBills.blockId);
    const by = new Map(rows.map((r) => [r.blockId, r]));
    return blocks.map((b) => ({
      ...b,
      highestSynced: by.get(b.id)?.highest ?? null,
      synced: by.get(b.id)?.synced ?? 0,
    }));
  }

  const openBlocks = async (deviceIds: readonly string[], exec: Db | Tx = db) =>
    deviceIds.length === 0
      ? []
      : exec
          .select()
          .from(posNumberBlocks)
          .where(
            and(
              inArray(posNumberBlocks.deviceId, [...deviceIds]),
              eq(posNumberBlocks.status, 'open'),
            ),
          )
          .orderBy(asc(posNumberBlocks.createdAt), asc(posNumberBlocks.firstNumber));

  /** §3: closes a block, voiding what its device will never use; audited. */
  async function closeIn(tx: Tx, unlocked: PosBlock, reason: BlockCloseReason, actor: Actor) {
    // Under the block's lock, which a sync into it also takes: no bill lands while it closes.
    const [locked] = await tx
      .select()
      .from(posNumberBlocks)
      .where(eq(posNumberBlocks.id, unlocked.id))
      .for('update');
    const block = locked!;
    if (block.status === 'closed') return block;
    BLOCK.assert(block.status, 'closed');
    const [progress] = await withProgress([block], tx);
    const voided = reason === 'used' ? null : voidedFrom(block, progress!.highestSynced);
    const [row] = await tx
      .update(posNumberBlocks)
      .set({ status: 'closed', closedReason: reason, voidedFrom: voided, closedAt: clock.now() })
      .where(eq(posNumberBlocks.id, block.id))
      .returning();
    await store.audit(
      tx,
      actor,
      'pos.block.closed',
      { type: 'pos_number_block', id: block.id },
      {
        reason,
        voidedFrom: voided,
        lastNumber: block.lastNumber,
      },
    );
    return row!;
  }

  return {
    settingsOf,
    withProgress,
    closeIn,

    /** Owners' settings (§4): a new prefix applies to blocks drawn after it. */
    async saveSettings(sellerOrgId: string, input: SettingsInput, actor: Actor) {
      const prefix = input.prefix.trim().toUpperCase();
      const upiId = input.upiId?.trim() || null;
      const upiName = input.upiName?.trim() || null;
      if (!PREFIX.test(prefix)) {
        throw new AppError(
          'SETTINGS_INVALID',
          422,
          'A prefix is 1 to 3 letters or digits, starting with a letter.',
        );
      }
      if ((upiId === null) !== (upiName === null) || (upiId !== null && !UPI_ID.test(upiId))) {
        throw new AppError(
          'SETTINGS_INVALID',
          422,
          'A UPI id (name@bank) goes with the name it pays.',
        );
      }
      if (upiName !== null && upiName.length > 60) {
        throw new AppError('SETTINGS_INVALID', 422, 'The UPI payee name is at most 60 characters.');
      }
      if (
        !Number.isInteger(input.blockSize) ||
        input.blockSize < MIN_BLOCK_SIZE ||
        input.blockSize > MAX_BLOCK_SIZE
      ) {
        throw new AppError(
          'SETTINGS_INVALID',
          422,
          `A block holds ${MIN_BLOCK_SIZE} to ${MAX_BLOCK_SIZE} numbers.`,
        );
      }
      const now = clock.now();
      const values = {
        prefix,
        upiId,
        upiName,
        blockSize: input.blockSize,
        updatedBy: actor.id,
        updatedAt: now,
      };
      return db.transaction(async (tx) => {
        await tx
          .insert(posSettings)
          .values({ sellerOrgId, ...values, createdAt: now })
          .onConflictDoUpdate({ target: posSettings.sellerOrgId, set: values });
        await store.audit(
          tx,
          actor,
          'pos.settings.updated',
          { type: 'pos_settings', id: sellerOrgId },
          {
            prefix,
            upi: upiId !== null,
            blockSize: input.blockSize,
          },
        );
        return settingsOf(sellerOrgId, tx);
      });
    },

    /** The seller's tablets, newest first, with their open blocks. */
    async list(sellerOrgId: string) {
      const devices = await db
        .select()
        .from(posDevices)
        .where(eq(posDevices.sellerOrgId, sellerOrgId))
        .orderBy(asc(posDevices.createdAt));
      const blocks = await withProgress(await openBlocks(devices.map((d) => d.id)));
      return devices.map((device) => ({
        device,
        blocks: blocks.filter((b) => b.deviceId === device.id),
      }));
    },

    /** One tablet with its open blocks and its shop. */
    async get(sellerOrgId: string, deviceId: string) {
      const device = await store.device(sellerOrgId, deviceId);
      const blocks = await withProgress(await openBlocks([device.id]));
      return { device, blocks };
    },

    /** §4: a tablet for one of the seller's open shops; the seller must be GST-registered. */
    async register(sellerOrgId: string, input: { locationId: string; name: string }, actor: Actor) {
      const name = input.name.trim();
      if (name.length < 1 || name.length > 60) {
        throw new AppError('DEVICE_INVALID', 422, 'Name the tablet in 1 to 60 characters.');
      }
      const location = await ports.location(sellerOrgId, input.locationId);
      if (!location) throw new AppError('LOCATION_NOT_FOUND', 404, 'No such location.');
      if (location.status !== 'active') {
        throw new AppError('LOCATION_CLOSED', 409, 'Reopen the location before billing from it.');
      }
      if (!(await ports.seller(sellerOrgId))) {
        throw new AppError(
          'SELLER_NOT_REGISTERED',
          409,
          'Bills need the business’s GSTIN: finish onboarding first.',
        );
      }
      const now = clock.now();
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(posDevices)
          .values({
            id: newId('pdv'),
            sellerOrgId,
            locationId: location.id,
            name,
            status: 'active',
            registeredBy: actor.id,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        await store.audit(
          tx,
          actor,
          'pos.device.registered',
          { type: 'pos_device', id: row!.id },
          {
            locationId: location.id,
            name,
          },
        );
        return row!;
      });
    },

    /** §3: retires a tablet and closes its open blocks, voiding their unused numbers. */
    async retire(sellerOrgId: string, deviceId: string, actor: Actor): Promise<PosDevice> {
      return db.transaction(async (tx) => {
        const device = await store.lockDevice(tx, sellerOrgId, deviceId);
        if (device.status === 'retired') return device;
        DEVICE.assert(device.status, 'retired');
        for (const block of await openBlocks([device.id], tx))
          await closeIn(tx, block, 'retired', actor);
        const now = clock.now();
        const [row] = await tx
          .update(posDevices)
          .set({ status: 'retired', retiredBy: actor.id, retiredAt: now, updatedAt: now })
          .where(eq(posDevices.id, device.id))
          .returning();
        await store.audit(
          tx,
          actor,
          'pos.device.retired',
          { type: 'pos_device', id: device.id },
          {},
        );
        return row!;
      });
    },

    /**
     * §3: a new block of the seller's numbers for an active tablet with fewer than two open, in
     * this financial year, from the series of the prefix in force (P2).
     */
    async draw(sellerOrgId: string, deviceId: string, actor: Actor): Promise<BlockView> {
      return db.transaction(async (tx) => {
        const device = await store.lockDevice(tx, sellerOrgId, deviceId);
        if (device.status !== 'active')
          throw new AppError('DEVICE_RETIRED', 409, 'This tablet is retired.');
        const fy = financialYear(clock.now());
        const open = await openBlocks([device.id], tx);
        if (open.filter((b) => b.financialYear === fy).length >= MAX_OPEN_BLOCKS) {
          throw new AppError('BLOCKS_ENOUGH', 409, 'This tablet holds enough numbers already.');
        }
        const settings = await settingsOf(sellerOrgId, tx);
        const range = await store.take(
          tx,
          { sellerOrgId, financialYear: fy, prefix: settings.prefix, kind: 'bill' },
          settings.blockSize,
        );
        const [row] = await tx
          .insert(posNumberBlocks)
          .values({
            id: newId('pnb'),
            sellerOrgId,
            deviceId: device.id,
            financialYear: fy,
            prefix: settings.prefix,
            firstNumber: range.first,
            lastNumber: range.last,
            status: 'open',
            createdBy: actor.id,
            createdAt: clock.now(),
          })
          .returning();
        await store.audit(
          tx,
          actor,
          'pos.block.drawn',
          { type: 'pos_number_block', id: row!.id },
          {
            deviceId: device.id,
            financialYear: fy,
            prefix: settings.prefix,
            first: range.first,
            last: range.last,
          },
        );
        return { ...row!, highestSynced: null, synced: 0 };
      });
    },

    /** §3: an owner closes a block early (a lost tablet, a new year); its unused numbers void. */
    async close(sellerOrgId: string, blockId: string, actor: Actor): Promise<PosBlock> {
      return db.transaction(async (tx) => {
        const [block] = await tx
          .select()
          .from(posNumberBlocks)
          .where(and(eq(posNumberBlocks.id, blockId), eq(posNumberBlocks.sellerOrgId, sellerOrgId)))
          .for('update');
        if (!block) throw new AppError('NOT_FOUND', 404, 'No such block.');
        if (block.status === 'closed') return block;
        return closeIn(tx, block, 'closed', actor);
      });
    },
  };
}

export type PosDevices = ReturnType<typeof createPosDevices>;
