// Shared data access for the network module (docs/design/network.md §2, §3): party locks, the
// party state machine, sealing and audit. Lock order everywhere: the party row, then its checks.
import { PartyStatusChangedV1 } from '@platform/contracts';
import { createSealer, keyedHash, writeAudit } from '@platform/db-kit';
import { AppError, stateMachine, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db } from '@platform/outbox';
import { and, desc, eq } from 'drizzle-orm';
import { shippedSettings, type SettingsReader } from '../settings';
import { backgroundChecks, networkParties, type CheckScope, type PartyStatus } from './schema';

type PartyRow = typeof networkParties.$inferSelect;
type CheckRow = typeof backgroundChecks.$inferSelect;
/** A party as the module works with it: the PAN opened, its seal and hash left in the table. */
export type Party = Omit<PartyRow, 'panEnc' | 'panHash'> & { pan: string };
/** A check with its findings and review note opened; only network:manage sees them (I6). */
export type BackgroundCheck = Omit<CheckRow, 'findingsEnc' | 'reviewNoteEnc'> & {
  findings: string | null;
  reviewNote: string | null;
};
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** core-api's data key and hash key (CORE_API_DATA_KEY, CORE_API_HMAC_KEY), base64. */
export interface NetworkKeys {
  dataKey: string;
  hmacKey: string;
}

export interface Actor {
  type: 'user' | 'staff' | 'system';
  id?: string | undefined;
  requestId?: string | undefined;
}
export const SYSTEM: Actor = { type: 'system' };

export const PARTY = stateMachine<PartyStatus>('network party', {
  draft: ['in_review'],
  in_review: ['draft', 'verified', 'rejected'],
  verified: ['draft', 'suspended'],
  rejected: ['draft'],
  suspended: ['draft', 'verified'],
});

export const partyNotFound = () =>
  new AppError('NOT_FOUND', 404, 'This organisation has not applied.');
export const unavailable = () =>
  new AppError('PROVIDER_UNAVAILABLE', 503, 'Verification is unavailable; try again shortly.');
export const isUniqueViolation = (error: unknown): boolean =>
  (error as { cause?: { code?: string } }).cause?.code === '23505' ||
  (error as { code?: string }).code === '23505';

export function createStore({
  db,
  clock,
  keys,
  settings = shippedSettings,
}: {
  db: Db;
  clock: Clock;
  keys: NetworkKeys;
  /** The settings register (configuration.md S3); the shipped defaults when not given. */
  settings?: SettingsReader | undefined;
}) {
  const sealer = createSealer(keys.dataKey);
  const audit = (
    tx: Tx,
    actor: Actor,
    action: string,
    aggregate: { type: string; id: string },
    after: unknown,
  ) =>
    writeAudit(
      tx,
      {
        actor: actor.id ? { type: actor.type, id: actor.id } : { type: actor.type },
        action,
        aggregate,
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /** The keyed hash of a PAN, for exact search; PANs are upper case. */
  const panHash = (pan: string) => keyedHash(keys.hmacKey, pan.toUpperCase());
  const seal = (text: string | null) => (text === null ? null : sealer.seal(text));
  const open = (sealed: string | null) => (sealed === null ? null : sealer.open(sealed));

  const toParty = ({ panEnc, panHash: _hash, ...row }: PartyRow): Party => ({
    ...row,
    pan: sealer.open(panEnc),
  });
  const toCheck = ({ findingsEnc, reviewNoteEnc, ...row }: CheckRow): BackgroundCheck => ({
    ...row,
    findings: open(findingsEnc),
    reviewNote: open(reviewNoteEnc),
  });

  /** The party row under `for update`, or undefined when the organisation has not applied. */
  async function tryLock(tx: Tx, orgId: string): Promise<Party | undefined> {
    const [row] = await tx
      .select()
      .from(networkParties)
      .where(eq(networkParties.orgId, orgId))
      .for('update');
    return row && toParty(row);
  }

  return {
    db,
    clock,
    settings,
    audit,
    panHash,
    seal,
    toParty,
    toCheck,
    tryLock,

    /** The PAN's columns: sealed, and its hash. */
    sealPan: (pan: string) => ({ panEnc: sealer.seal(pan), panHash: panHash(pan) }),

    async find(orgId: string): Promise<Party | undefined> {
      const [row] = await db.select().from(networkParties).where(eq(networkParties.orgId, orgId));
      return row && toParty(row);
    },

    async lock(tx: Tx, orgId: string): Promise<Party> {
      const party = await tryLock(tx, orgId);
      if (!party) throw partyNotFound();
      return party;
    },

    /**
     * The business's own checks, or with `scope` its members' (T4), newest first; ULIDs break ties
     * within one clock tick.
     */
    async checksOf(
      orgId: string,
      tx: Db | Tx = db,
      scope: CheckScope = 'party',
    ): Promise<BackgroundCheck[]> {
      const rows = await tx
        .select()
        .from(backgroundChecks)
        .where(and(eq(backgroundChecks.orgId, orgId), eq(backgroundChecks.scope, scope)))
        .orderBy(desc(backgroundChecks.createdAt), desc(backgroundChecks.id));
      return rows.map(toCheck);
    },

    /** One person's checks in the business, newest first: of `scope`, or of either (T4). */
    async subjectChecksOf(
      orgId: string,
      subjectUserId: string,
      scope?: CheckScope,
    ): Promise<BackgroundCheck[]> {
      const rows = await db
        .select()
        .from(backgroundChecks)
        .where(
          and(
            eq(backgroundChecks.orgId, orgId),
            eq(backgroundChecks.subjectUserId, subjectUserId),
            scope ? eq(backgroundChecks.scope, scope) : undefined,
          ),
        )
        .orderBy(desc(backgroundChecks.createdAt), desc(backgroundChecks.id));
      return rows.map(toCheck);
    },

    /**
     * Moves a locked party through the state machine (409 on an undeclared move) and audits it;
     * `set` adds columns to the same update. The note is Ops' words, so audit keeps its length.
     */
    async transition(
      tx: Tx,
      party: Party,
      to: PartyStatus,
      note: string | null,
      actor: Actor,
      set: Partial<Pick<PartyRow, 'submittedBy' | 'tradeTier' | 'tradeTierNote'>> = {},
    ): Promise<Party> {
      PARTY.assert(party.status, to);
      const now = clock.now();
      const [row] = await tx
        .update(networkParties)
        .set({
          status: to,
          statusNote: note,
          updatedAt: now,
          ...(to === 'verified' && !party.verifiedAt ? { verifiedAt: now } : {}),
          ...set,
        })
        .where(eq(networkParties.orgId, party.orgId))
        .returning();
      await audit(
        tx,
        actor,
        'network.party.status_changed',
        { type: 'network_party', id: party.orgId },
        { from: party.status, to, noteLength: note?.length ?? null },
      );
      // The vendor hears of every decision (pro-app.md §5); ids and statuses only.
      await enqueueEvent(
        tx,
        PartyStatusChangedV1,
        {
          data: { orgId: party.orgId, kind: party.kind, from: party.status, to },
          producer: 'core-api',
        },
        clock,
      );
      return toParty(row as PartyRow);
    },
  };
}

export type Store = ReturnType<typeof createStore>;
