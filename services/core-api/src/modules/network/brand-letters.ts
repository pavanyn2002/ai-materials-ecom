// Brand-authorisation letters (docs/design/buyer-extras.md DL8–DL10; FG-13): a verified seller
// uploads the letter of a brand that is not on the platform; Ops verify, reject or revoke it; the
// seller withdraws it. While verified and in force it gives the seller's listings of the brand the
// "authorised" badge (supply.ts reads `lettersFor`). Every move writes its audit row in its
// transaction; the rows carry ids, codes and counts, never the file.
import { AppError, newId } from '@platform/kernel';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { gstStates, PLACE_KINDS } from '../pricing';
import {
  LETTER,
  LETTER_DECISION_TO,
  LIVE_LETTER,
  letterProblem,
  MAX_LIVE_LETTERS,
  type LetterDecision,
  type LetterInput,
  type LetterStatus,
} from './brand-letter-rules';
import { networkBrandLetters, type BrandLetterRow } from './brand-letter-schema';
import { networkParties } from './schema';
import { BRAND_LETTER_MAX_MONTHS } from './settings';
import { isUniqueViolation, type Actor, type Store, type Tx } from './store';
import { brandKey } from './supply-rules';
import { networkBrands } from './supply-schema';

/** What letters ask of Media (wired in network-wiring.ts). */
export interface BrandLetterPorts {
  /** Which of `ids` are the organisation's own live `brand_letter` uploads, taken. */
  letterFiles(orgId: string, ids: readonly string[]): Promise<Set<string>>;
  /** Short-lived links to the files, for the seller and for Ops. */
  fileUrls(ids: readonly string[]): Promise<Map<string, { status: string; url: string | null }>>;
}

export const noBrandLetterPorts: BrandLetterPorts = {
  letterFiles: async () => new Set(),
  fileUrls: async () => new Map(),
};

export type BrandLetter = BrandLetterRow;

const audited = (id: string) => ({ type: 'network_brand_letter', id });
const notFound = () => new AppError('NOT_FOUND', 404, 'No such letter.');
const normalName = (name: string) => name.trim().replace(/\s+/g, ' ');
/** India's calendar day of an instant. */
export const istDay = (at: Date): string =>
  new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);

export function createBrandLetters(store: Store, ports: BrandLetterPorts) {
  const { db, clock, settings } = store;

  async function locked(tx: Tx, id: string): Promise<BrandLetterRow> {
    const [row] = await tx
      .select()
      .from(networkBrandLetters)
      .where(eq(networkBrandLetters.id, id))
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  async function move(
    tx: Tx,
    letter: BrandLetterRow,
    to: LetterStatus,
    note: string | null,
    actor: Actor,
    action: string,
  ): Promise<BrandLetterRow> {
    LETTER.assert(letter.status, to);
    const now = clock.now();
    const [row] = await tx
      .update(networkBrandLetters)
      .set({
        status: to,
        statusNote: note,
        decidedBy: actor.id ?? null,
        decidedAt: now,
        updatedAt: now,
      })
      .where(eq(networkBrandLetters.id, letter.id))
      .returning();
    await store.audit(tx, actor, action, audited(letter.id), {
      orgId: letter.orgId,
      from: letter.status,
      to,
      ...(note ? { noteLength: note.length } : {}),
    });
    return row!;
  }

  /** DL8: the brand is claimed on the platform (pending or verified): its own channel decides. */
  async function onPlatform(exec: Pick<Store['db'], 'select'>, key: string): Promise<boolean> {
    const [row] = await exec
      .select({ id: networkBrands.id })
      .from(networkBrands)
      .where(
        and(eq(networkBrands.nameKey, key), inArray(networkBrands.status, ['pending', 'verified'])),
      );
    return row !== undefined;
  }

  return {
    /** The seller's letters, live first, newest first. */
    async lettersOf(orgId: string): Promise<BrandLetter[]> {
      return db
        .select()
        .from(networkBrandLetters)
        .where(eq(networkBrandLetters.orgId, orgId))
        .orderBy(
          sql`case when ${networkBrandLetters.status} in ('pending', 'verified') then 0 else 1 end`,
          desc(networkBrandLetters.createdAt),
          desc(networkBrandLetters.id),
        );
    },

    /** DL8: a seller uploads a brand's letter; Ops then verify it. */
    async upload(
      orgId: string,
      input: LetterInput & { fileId: string },
      actor: Actor,
    ): Promise<BrandLetter> {
      const today = istDay(clock.now());
      const stateCodes = [...new Set(input.stateCodes)].sort();
      const problem = letterProblem(
        { ...input, stateCodes },
        today,
        settings.at(BRAND_LETTER_MAX_MONTHS),
      );
      if (problem) {
        throw new AppError('LETTER_INVALID', 422, 'Check the letter’s details.', { problem });
      }
      const states = gstStates(settings);
      const unknown = stateCodes.filter((code) => !states.inUse(code, PLACE_KINDS));
      if (unknown.length > 0) {
        throw new AppError(
          'LETTER_INVALID',
          422,
          `Not a state or UT in use: ${unknown.join(', ')}.`,
          {
            problem: 'states',
          },
        );
      }
      const name = normalName(input.brand);
      const key = brandKey(name);
      const files = await ports.letterFiles(orgId, [input.fileId]);
      if (!files.has(input.fileId)) {
        throw new AppError('FILE_NOT_FOUND', 422, 'Upload the letter first.');
      }
      return db.transaction(async (tx) => {
        const party = await store.lock(tx, orgId);
        if (party.kind !== 'seller' || party.status !== 'verified') {
          throw new AppError(
            'LETTER_OWNER_INVALID',
            422,
            'Only a verified seller can upload a letter.',
          );
        }
        if (await onPlatform(tx, key)) {
          throw new AppError(
            'BRAND_ON_PLATFORM',
            409,
            'This brand is on the platform: ask it to authorise you there.',
          );
        }
        const [{ live } = { live: 0 }] = await tx
          .select({ live: sql<number>`count(*)::int` })
          .from(networkBrandLetters)
          .where(
            and(
              eq(networkBrandLetters.orgId, orgId),
              inArray(networkBrandLetters.status, [...LIVE_LETTER]),
            ),
          );
        if (live >= MAX_LIVE_LETTERS) {
          throw new AppError('LETTER_LIMIT', 409, 'Withdraw a letter before adding another.');
        }
        const now = clock.now();
        const id = newId('blt');
        try {
          await tx.insert(networkBrandLetters).values({
            id,
            orgId,
            brandName: name,
            brandKey: key,
            role: input.role,
            stateCodes,
            fileId: input.fileId,
            issuedOn: input.issuedOn,
            validUntil: input.validUntil,
            status: 'pending',
            createdBy: actor.id ?? 'system',
            createdAt: now,
            updatedAt: now,
          });
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
          throw new AppError('LETTER_EXISTS', 409, 'You already have a letter for this brand.');
        }
        await store.audit(tx, actor, 'network.brand_letter.uploaded', audited(id), {
          orgId,
          role: input.role,
          states: stateCodes.length,
        });
        return (
          await tx.select().from(networkBrandLetters).where(eq(networkBrandLetters.id, id))
        )[0]!;
      });
    },

    /** DL9: the seller withdraws its own live letter; a repeat changes nothing. */
    async withdraw(orgId: string, letterId: string, actor: Actor): Promise<BrandLetter> {
      return db.transaction(async (tx) => {
        const letter = await locked(tx, letterId);
        if (letter.orgId !== orgId) throw notFound();
        if (letter.status === 'withdrawn') return letter;
        return move(tx, letter, 'withdrawn', null, actor, 'network.brand_letter.withdrawn');
      });
    },

    /** Ops' queue: letters by status (pending first by default), oldest first, with the seller. */
    async opsLetters(status: LetterStatus | undefined) {
      const rows = await db
        .select({ letter: networkBrandLetters, sellerName: networkParties.legalName })
        .from(networkBrandLetters)
        .innerJoin(networkParties, eq(networkParties.orgId, networkBrandLetters.orgId))
        .where(eq(networkBrandLetters.status, status ?? 'pending'))
        .orderBy(asc(networkBrandLetters.createdAt), asc(networkBrandLetters.id))
        .limit(200);
      return rows;
    },

    /** DL9: Ops verify, reject or revoke, with a note. Verifying refuses a brand now on the platform. */
    async decide(
      letterId: string,
      decision: LetterDecision,
      note: string,
      actor: Actor,
    ): Promise<BrandLetter> {
      return db.transaction(async (tx) => {
        const letter = await locked(tx, letterId);
        if (decision === 'verify' && (await onPlatform(tx, letter.brandKey))) {
          throw new AppError(
            'BRAND_ON_PLATFORM',
            409,
            'This brand is on the platform now; its own authorisations decide.',
          );
        }
        return move(
          tx,
          letter,
          LETTER_DECISION_TO[decision],
          note,
          actor,
          'network.brand_letter.decided',
        );
      });
    },

    /** Links to the files, for the seller's and Ops' screens. */
    fileUrls: (ids: readonly string[]) => ports.fileUrls(ids),
  };
}

export type BrandLetters = ReturnType<typeof createBrandLetters>;
