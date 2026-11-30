// A business's written authority for the platform to issue its tax invoices on its behalf (TC-08,
// docs/design/invoices-and-tax.md §1a; FG-06, seller-invoicing.md §2). The owner accepts the text
// in force (vendors in Pro, sellers in Seller Hub); the acceptance records who, when, the version,
// the text's SHA-256 and register row, and the request (the proof). The owner may withdraw it: a
// withdrawal ends the round, and only acceptances of the current round count. Before Projects,
// Enquiries or Commerce ask Payments for an invoice in a business's name, they ask here
// (`assertInvoicingAuthority`); Ops list the registered vendors and sellers and where each stands.
import { createHash } from 'node:crypto';
import { AppError, istDate, newId } from '@platform/kernel';
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import {
  INVOICING_AUTHORITY_GRACE_UNTIL,
  INVOICING_AUTHORITY_HONOUR_EARLIER,
  INVOICING_AUTHORITY_REQUIRED,
  INVOICING_AUTHORITY_TEXT,
  INVOICING_AUTHORITY_VERSION,
} from './invoicing-authority-settings';
import {
  networkInvoicingAuthorities,
  networkInvoicingAuthorityRevocations,
  networkParties,
} from './schema';
import { isUniqueViolation, partyNotFound, type Actor, type Store, type Tx } from './store';

export type AuthorityRow = typeof networkInvoicingAuthorities.$inferSelect;
export type RevocationRow = typeof networkInvoicingAuthorityRevocations.$inferSelect;
/**
 * current: the version and text in force, this round; outdated: only an earlier one; missing:
 * none ever; revoked (FG-06): withdrawn and not accepted again since.
 */
export type AuthorityStatus = 'current' | 'outdated' | 'missing' | 'revoked';
export const AUTHORITY_STATUSES = ['current', 'outdated', 'missing', 'revoked'] as const;
/** The kinds of business invoiced in their own name (FG-06: sellers beside vendors). */
export const AUTHORITY_PARTY_KINDS = ['vendor', 'seller'] as const;
export type AuthorityPartyKind = (typeof AUTHORITY_PARTY_KINDS)[number];

/** The authority in force: its version, its words, their hash and the register row they came from. */
export interface AuthorityTerms {
  required: boolean;
  honourEarlier: boolean;
  version: string;
  text: string;
  textSha256: string;
  textRowId: string | null;
  /** FG-06: the last IST day of the grace (`YYYY-MM-DD`); null: none. */
  graceUntil: string | null;
}

/** Where a business stands. `authorises`: an invoice may be issued in its name now. */
export interface AuthorityState {
  status: AuthorityStatus;
  authorises: boolean;
  /** Authorised only by the grace (FG-06). */
  inGrace: boolean;
  /** Its latest acceptance of the current round, of any version. */
  latest: AuthorityRow | null;
}

/** One line of the history: an acceptance or a withdrawal, newest first. */
export type AuthorityEvent =
  | { event: 'accepted'; id: string; at: Date; by: string; version: string; round: number }
  | { event: 'revoked'; id: string; at: Date; by: string; reason: string | null; round: number };

/** The hex SHA-256 of the text, as an acceptance records it. */
export const authorityTextSha256 = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

type Accepted = Pick<AuthorityRow, 'version' | 'textSha256' | 'acceptedAt'> & {
  round?: number | undefined;
};

/** The round of the business (its withdrawals) and whether today is in the grace. */
export interface AuthorityContext {
  round: number;
  inGrace: boolean;
}
const FIRST_ROUND: AuthorityContext = { round: 0, inGrace: false };

/**
 * Pure: a business's state from its acceptances (any order, any round), the terms in force and
 * its round. Only the current round's acceptances count. An earlier version, or the same version
 * with other words, is `outdated`; it authorises only while `honour_earlier_versions` is on. A
 * withdrawal never authorises, required or not (the business said no in writing); otherwise the
 * grace and "not required" authorise.
 */
export function authorityState(
  rows: readonly Accepted[],
  terms: Pick<AuthorityTerms, 'required' | 'honourEarlier' | 'version' | 'textSha256'>,
  context: AuthorityContext = FIRST_ROUND,
): { status: AuthorityStatus; authorises: boolean; inGrace: boolean } {
  const live = rows.filter((r) => (r.round ?? 0) === context.round);
  const current = live.some(
    (r) => r.version === terms.version && r.textSha256 === terms.textSha256,
  );
  const status: AuthorityStatus = current
    ? 'current'
    : live.length > 0
      ? 'outdated'
      : context.round > 0
        ? 'revoked'
        : 'missing';
  if (status === 'revoked') return { status, authorises: false, inGrace: false };
  const byTerms =
    !terms.required || status === 'current' || (status === 'outdated' && terms.honourEarlier);
  if (byTerms) return { status, authorises: true, inGrace: false };
  return { status, authorises: context.inGrace, inGrace: context.inGrace };
}

/** Ops' list at most: every registered vendor and seller not rejected (the platform has far fewer). */
const OPS_LIMIT = 500;
/** The owner's history at most. */
const HISTORY_LIMIT = 50;

export function createInvoicingAuthority(store: Store) {
  const { db, clock, settings } = store;

  /** The terms in force at `at`, from the register (the shipped draft until the lawyer's). */
  function termsAt(at: Date): AuthorityTerms {
    const text = settings.ref(INVOICING_AUTHORITY_TEXT, at);
    const wording = String(text.value);
    const grace = settings.at(INVOICING_AUTHORITY_GRACE_UNTIL, at);
    return {
      required: settings.at(INVOICING_AUTHORITY_REQUIRED, at),
      honourEarlier: settings.at(INVOICING_AUTHORITY_HONOUR_EARLIER, at),
      version: settings.at(INVOICING_AUTHORITY_VERSION, at),
      text: wording,
      textSha256: authorityTextSha256(wording),
      textRowId: text.rowId,
      graceUntil: grace === 'none' ? null : grace,
    };
  }

  const contextOf = (terms: AuthorityTerms, round: number, at: Date): AuthorityContext => ({
    round,
    inGrace: terms.graceUntil !== null && istDate(at) <= terms.graceUntil,
  });

  async function rowsOf(orgIds: readonly string[]): Promise<AuthorityRow[]> {
    if (orgIds.length === 0) return [];
    return db
      .select()
      .from(networkInvoicingAuthorities)
      .where(inArray(networkInvoicingAuthorities.orgId, [...orgIds]))
      .orderBy(desc(networkInvoicingAuthorities.acceptedAt), desc(networkInvoicingAuthorities.id));
  }

  async function revocationsOf(orgIds: readonly string[]): Promise<RevocationRow[]> {
    if (orgIds.length === 0) return [];
    return db
      .select()
      .from(networkInvoicingAuthorityRevocations)
      .where(inArray(networkInvoicingAuthorityRevocations.orgId, [...orgIds]))
      .orderBy(desc(networkInvoicingAuthorityRevocations.revokedAt));
  }

  function stateOf(
    rows: readonly AuthorityRow[],
    revocations: number,
    terms: AuthorityTerms,
  ): AuthorityState {
    const context = contextOf(terms, revocations, clock.now());
    const live = rows.filter((r) => r.round === context.round);
    return { ...authorityState(rows, terms, context), latest: live[0] ?? null };
  }

  /** Acceptances and withdrawals, newest first. */
  function historyOf(rows: readonly AuthorityRow[], revoked: readonly RevocationRow[]) {
    const events: AuthorityEvent[] = [
      ...rows.map((r) => ({
        event: 'accepted' as const,
        id: r.id,
        at: r.acceptedAt,
        by: r.acceptedBy,
        version: r.version,
        round: r.round,
      })),
      ...revoked.map((r) => ({
        event: 'revoked' as const,
        id: r.id,
        at: r.revokedAt,
        by: r.revokedBy,
        reason: r.reason,
        round: r.round,
      })),
    ];
    return (
      events
        // Newest first; in one round, its withdrawal came after its acceptances.
        .sort(
          (a, b) =>
            b.at.getTime() - a.at.getTime() ||
            b.round - a.round ||
            Number(b.event === 'revoked') - Number(a.event === 'revoked'),
        )
        .slice(0, HISTORY_LIMIT)
    );
  }

  async function invoicingAuthority(orgId: string) {
    const party = await store.find(orgId);
    if (!party) throw partyNotFound();
    const terms = termsAt(clock.now());
    const [rows, revoked] = await Promise.all([rowsOf([orgId]), revocationsOf([orgId])]);
    return {
      terms,
      ...stateOf(rows, revoked.length, terms),
      history: historyOf(rows, revoked),
      partyKind: party.kind,
      /** Only a registered business has invoices issued in its own name. */
      needed: party.gstClassification === 'registered',
    };
  }

  /** The business's round now: its withdrawals so far (read under the party's lock). */
  async function roundIn(tx: Tx, orgId: string): Promise<number> {
    const rows = await tx
      .select({ round: networkInvoicingAuthorityRevocations.round })
      .from(networkInvoicingAuthorityRevocations)
      .where(eq(networkInvoicingAuthorityRevocations.orgId, orgId));
    return rows.length;
  }

  const ownerOnly = (actor: Actor, what: string) => {
    if (actor.type !== 'user' || !actor.id) {
      throw new AppError('FORBIDDEN', 403, `Only the business’s owner ${what} the authority.`);
    }
  };

  return {
    invoicingAuthority,

    /**
     * The owner accepts the version and the words it was shown (their SHA-256); either no longer
     * in force is refused, so nobody accepts words they did not read, even when the text changed
     * under the same version. Accepting the same words again in a round changes nothing; after a
     * withdrawal it is a new acceptance (FG-06).
     */
    async acceptInvoicingAuthority(
      orgId: string,
      input: { version: string; textSha256: string },
      actor: Actor,
    ) {
      ownerOnly(actor, 'accepts');
      const party = await store.find(orgId);
      if (!party) throw partyNotFound();
      const now = clock.now();
      const terms = termsAt(now);
      if (input.version !== terms.version || input.textSha256 !== terms.textSha256) {
        throw new AppError(
          'INVOICING_AUTHORITY_VERSION',
          409,
          'The authority has changed since you read it: read the version in force and accept that.',
          { version: terms.version, textSha256: terms.textSha256 },
        );
      }
      try {
        await db.transaction(async (tx) => {
          // The party's lock orders an acceptance and a withdrawal (FG-06).
          await store.lock(tx, orgId);
          const round = await roundIn(tx, orgId);
          const [row] = await tx
            .insert(networkInvoicingAuthorities)
            .values({
              id: newId('nia'),
              orgId,
              version: terms.version,
              textSha256: terms.textSha256,
              textRowId: terms.textRowId,
              acceptedBy: actor.id!,
              acceptedAt: now,
              method: 'click_through',
              requestId: actor.requestId ?? null,
              round,
            })
            .onConflictDoNothing()
            .returning();
          if (!row) return;
          await store.audit(
            tx,
            actor,
            'network.invoicing_authority.accepted',
            { type: 'network_party', id: orgId },
            {
              id: row.id,
              version: row.version,
              textSha256: row.textSha256,
              textRowId: row.textRowId,
              method: row.method,
              round: row.round,
            },
          );
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
      return invoicingAuthority(orgId);
    },

    /**
     * FG-06 (seller-invoicing.md §2.1): the owner withdraws its authority. Only one given in this
     * round can be withdrawn (409 otherwise); a second withdrawal in the round changes nothing.
     * Invoices already issued, and their credit and debit notes, are not affected.
     */
    async revokeInvoicingAuthority(orgId: string, input: { reason: string | null }, actor: Actor) {
      ownerOnly(actor, 'withdraws');
      const now = clock.now();
      try {
        await db.transaction(async (tx) => {
          await store.lock(tx, orgId);
          const round = await roundIn(tx, orgId);
          const given = await tx
            .select({ id: networkInvoicingAuthorities.id })
            .from(networkInvoicingAuthorities)
            .where(
              and(
                eq(networkInvoicingAuthorities.orgId, orgId),
                eq(networkInvoicingAuthorities.round, round),
              ),
            )
            .limit(1);
          if (given.length === 0) {
            throw new AppError(
              'INVOICING_AUTHORITY_NOT_GIVEN',
              409,
              'There is no authority in force to withdraw.',
            );
          }
          const [row] = await tx
            .insert(networkInvoicingAuthorityRevocations)
            .values({
              id: newId('nir'),
              orgId,
              round,
              reason: input.reason,
              revokedBy: actor.id!,
              revokedAt: now,
              requestId: actor.requestId ?? null,
            })
            .onConflictDoNothing()
            .returning();
          if (!row) return;
          await store.audit(
            tx,
            actor,
            'network.invoicing_authority.revoked',
            { type: 'network_party', id: orgId },
            { id: row.id, round: row.round, reasonLength: row.reason?.length ?? null },
          );
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
      return invoicingAuthority(orgId);
    },

    /**
     * Refuses unless an invoice may be issued in this business's name now (TC-08; FG-06 for
     * sellers): asked before a release, the pricing that schedules one, or a seller's goods
     * invoice. A withdrawal refuses even while the authority is not required.
     */
    async assertInvoicingAuthority(orgId: string): Promise<void> {
      const terms = termsAt(clock.now());
      const [rows, revoked] = await Promise.all([rowsOf([orgId]), revocationsOf([orgId])]);
      if (!terms.required && revoked.length === 0) return;
      const state = stateOf(rows, revoked.length, terms);
      if (state.authorises) return;
      const party = await store.find(orgId);
      const where =
        party?.kind === 'seller' ? 'Seller Hub under Invoicing' : 'Pro under Verification';
      const message =
        state.status === 'revoked'
          ? `The business has withdrawn its authority for the platform to issue its tax invoices; its owner accepts it again in ${where}.`
          : state.status === 'outdated'
            ? `The ${party?.kind ?? 'vendor'} has not accepted the current version of its authority for the platform to issue its tax invoices; its owner accepts it in ${where}.`
            : `The ${party?.kind ?? 'vendor'} has not given the platform its written authority to issue its tax invoices; its owner accepts it in ${where}.`;
      throw new AppError('INVOICING_AUTHORITY_MISSING', 409, message, {
        orgId,
        version: terms.version,
        status: state.status,
      });
    },

    /**
     * Ops (TC-08; FG-06 with sellers): every registered vendor and seller that is not rejected,
     * with where its authority stands, those without one first; `status` keeps one state, `kind`
     * one kind of business.
     */
    async invoicingAuthorities(filter: { status?: AuthorityStatus; kind?: AuthorityPartyKind }) {
      const terms = termsAt(clock.now());
      const parties = await db
        .select({
          orgId: networkParties.orgId,
          legalName: networkParties.legalName,
          status: networkParties.status,
          kind: networkParties.kind,
        })
        .from(networkParties)
        .where(
          and(
            filter.kind
              ? eq(networkParties.kind, filter.kind)
              : inArray(networkParties.kind, [...AUTHORITY_PARTY_KINDS]),
            eq(networkParties.gstClassification, 'registered'),
            ne(networkParties.status, 'rejected'),
          ),
        )
        .orderBy(asc(networkParties.legalName))
        .limit(OPS_LIMIT);
      const ids = parties.map((p) => p.orgId);
      const [rows, revoked] = await Promise.all([rowsOf(ids), revocationsOf(ids)]);
      const group = <T extends { orgId: string }>(list: readonly T[]) => {
        const byOrg = new Map<string, T[]>();
        for (const row of list) byOrg.set(row.orgId, [...(byOrg.get(row.orgId) ?? []), row]);
        return byOrg;
      };
      const accepted = group(rows);
      const withdrawn = group(revoked);
      const ORDER: Record<AuthorityStatus, number> = {
        revoked: 0,
        missing: 1,
        outdated: 2,
        current: 3,
      };
      const listed = parties
        .map((p) => ({
          party: p,
          ...stateOf(accepted.get(p.orgId) ?? [], withdrawn.get(p.orgId)?.length ?? 0, terms),
        }))
        .filter((entry) => !filter.status || entry.status === filter.status)
        .sort((a, b) => ORDER[a.status] - ORDER[b.status]);
      return { terms, parties: listed };
    },
  };
}
