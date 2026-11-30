// Vendor & Seller Network (docs/design/network.md): the application, PAN and GSTIN checks at the
// source, Ops' decisions, and the eligibility other modules ask for. Background checks: checks.ts.
import { AppError, newId, type Clock } from '@platform/kernel';
import { staticProviderSet, switchingProvider, type ProviderSet } from '@platform/kernel/providers';
import type { Db } from '@platform/outbox';
import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { createCheckService } from './checks';
import { createOnboardingDrafts, type DraftMedia } from './onboarding-drafts';
import { createMoneyService, unavailableMoneyGateway, type MoneyGateway } from './money';
import { createPayoutService, type PayoutGateway } from './payouts';
import { createProfileService, type NetworkPorts } from './profile';
import { createCrewService } from './crew';
import { createInvoicingAuthority } from './invoicing-authority';
import { createSupplierEinvoicing } from './supplier-einvoicing';
import { createLicences, noLicencePorts, type LicencePorts } from './licences';
import { createTeamService, noTeamPorts, type TeamPorts } from './team';
import { createBrandLetters, noBrandLetterPorts, type BrandLetterPorts } from './brand-letters';
import { createSupplyService, noSupplyPorts, type SupplyPorts } from './supply';
import { assertSecondPerson, createTradeService, noTradePorts, type TradePorts } from './trade';
import {
  unavailableVerification,
  VerificationUnavailableError,
  type VerificationProvider,
} from './provider';
import { REQUIRE_CARE_CONTACT } from './disclosure-settings';
import {
  applicationProblems,
  BUSINESS_FIELDS,
  disclosureMissing,
  financialYear,
  formatAddress,
  ineligibleReasons,
  PAYOUT_FIELDS,
  verificationReasons,
  type Application,
  type BusinessType,
  type GstClassification,
  type IneligibleReason,
  type PartyKind,
  type Profession,
  type RegisteredAddress,
  type WarningReason,
} from './rules';
import { approvalStamp, type ApprovalGate } from '../customise';
import { gstStates } from '../pricing';
import { VENDOR_ACTIVATE } from './approval-processes';
import type { SettingsReader } from '../settings';
import { MAX_SERVICE_PINCODES, MAX_TRADES } from './settings';
import { createVendorTrades, readTradeBook, tradesFor } from './vendor-trades';
import { networkParties, networkWarnings, type PartyStatus } from './schema';
import {
  createStore,
  isUniqueViolation,
  PARTY,
  partyNotFound,
  unavailable,
  type Actor,
  type NetworkKeys,
  type Party,
  type Store,
  type Tx,
} from './store';

export { BACKGROUND_NOTICE_VERSION } from './checks';
export type { Actor, BackgroundCheck, NetworkKeys, Party } from './store';

const LIST_LIMIT = 200;

/** What a customer sees of a party before choosing it (consumer-protection-2026.md CP1, CP3). */
export interface PartyDisclosure {
  gstin: string | null;
  udyamNumber: string | null;
  carePhone: string | null;
  careEmail: string | null;
}

export interface ApplicationInput {
  legalName: string;
  businessType: BusinessType;
  pan: string;
  gstClassification: GstClassification;
  gstin?: string | undefined;
  /** Unregistered: "turnover this financial year is below the registration threshold". */
  declaresTurnoverBelowThreshold?: boolean | undefined;
  suppliesMaterials: boolean;
  trades: string[];
  servicePincodes: string[];
  maxConcurrentJobs?: number | undefined;
  /** Left out: the address saved before stays (C8). */
  registeredAddress?: RegisteredAddress | undefined;
  /**
   * The party's own customer care and Udyam number (consumer-protection-2026.md CP1, CP3): left
   * out, the saved value stays; null clears it.
   */
  carePhone?: string | null | undefined;
  careEmail?: string | null | undefined;
  udyamNumber?: string | null | undefined;
  /** Trade buyers only (trade-accounts.md §2). */
  profession?: Profession | undefined;
}

export type Decision = 'approve' | 'return' | 'reject' | 'suspend' | 'reinstate';

export interface DecisionOptions {
  /** Approves although the PAN's name does not match the legal name; audited with the reason. */
  panNameOverride?: { reason: string } | undefined;
  /** Approving a trade buyer: its tier (trade-accounts.md T2), one that Pricing knows, or none. */
  tradeTier?: string | null | undefined;
}

/** Ops' decisions; approve and reinstate both verify, from different states (design §3). */
const DECISIONS: Record<Decision, { to: PartyStatus; from?: PartyStatus }> = {
  approve: { to: 'verified', from: 'in_review' },
  reinstate: { to: 'verified', from: 'suspended' },
  return: { to: 'draft' },
  reject: { to: 'rejected' },
  suspend: { to: 'suspended' },
};

/** What the audit log keeps of a party; `pan` and `gstin` are masked by key (I5). */
const auditView = (p: Party) => ({
  kind: p.kind,
  status: p.status,
  legalName: p.legalName,
  businessType: p.businessType,
  pan: p.pan,
  gstClassification: p.gstClassification,
  gstin: p.gstin,
  turnoverDeclaredFy: p.turnoverDeclaredFy,
  suppliesMaterials: p.suppliesMaterials,
  trades: p.trades,
  servicePincodes: p.servicePincodes,
  maxConcurrentJobs: p.maxConcurrentJobs,
  profession: p.profession,
  registeredAddress: p.registeredAddress
    ? { city: p.registeredAddress.city, pincode: p.registeredAddress.pincode }
    : null,
  // Business contacts, but whether each is given is enough here (CP1, CP3).
  carePhoneGiven: p.carePhone !== null,
  careEmailGiven: p.careEmail !== null,
  udyamNumberGiven: p.udyamNumber !== null,
});

/** A sent value, the saved one when left out, null when cleared or blank (CP1, CP3). */
const keptOrSent = (
  sent: string | null | undefined,
  saved: string | null | undefined,
  normalise: (value: string) => string = (value) => value,
): string | null => {
  if (sent === undefined) return saved ?? null;
  const value = sent === null ? '' : normalise(sent.trim());
  return value === '' ? null : value;
};

/** I5: business details are fixed outside `draft`. */
const isLocked = (party: Party, app: Application) =>
  party.status !== 'draft' && BUSINESS_FIELDS.some((field) => party[field] !== app[field]);

/** The details Payments was onboarded with that this save changes (SVC-17). */
const changedPayoutFields = (party: Party, app: Application) =>
  PAYOUT_FIELDS.filter((field) => party[field] !== app[field]);

/** Approving takes a second person: not whoever created or submitted the application (SVC-8). */
function toApplication(
  kind: PartyKind,
  input: ApplicationInput,
  existing: Party | undefined,
  now: Date,
): Application {
  const unregistered = input.gstClassification === 'unregistered';
  // A declaration lasts its financial year; saving without re-declaring keeps the last one.
  // Saying turnover is above the threshold withdraws the declaration.
  const declaredFy =
    input.declaresTurnoverBelowThreshold === undefined
      ? (existing?.turnoverDeclaredFy ?? null)
      : input.declaresTurnoverBelowThreshold
        ? financialYear(now)
        : null;
  return {
    kind,
    legalName: input.legalName.trim(),
    businessType: input.businessType,
    pan: input.pan,
    gstClassification: input.gstClassification,
    gstin: input.gstin ?? null,
    // Only an unregistered vendor declares its turnover (s.9(5)); a trade buyer is not paid.
    turnoverDeclaredFy: unregistered && kind === 'vendor' ? declaredFy : null,
    suppliesMaterials: input.suppliesMaterials,
    trades: [...new Set(input.trades)].sort(),
    servicePincodes: [...new Set(input.servicePincodes)].sort(),
    maxConcurrentJobs: input.maxConcurrentJobs ?? null,
    registeredAddress: input.registeredAddress
      ? { ...input.registeredAddress, state: input.registeredAddress.state.toUpperCase() }
      : (existing?.registeredAddress ?? null),
    carePhone: keptOrSent(input.carePhone, existing?.carePhone),
    careEmail: keptOrSent(input.careEmail, existing?.careEmail, (v) => v.toLowerCase()),
    udyamNumber: keptOrSent(input.udyamNumber, existing?.udyamNumber, (v) => v.toUpperCase()),
    profession: kind === 'trade_buyer' ? (input.profession ?? null) : null,
  };
}

/** What a save tells the payout side: an account it just made `outdated` (SVC-17). */
type PayoutHooks = Pick<ReturnType<typeof createPayoutService>, 'afterOutdated'>;

function createPartyService(
  store: Store,
  provider: VerificationProvider,
  payouts: PayoutHooks,
  trade: Pick<ReturnType<typeof createTradeService>, 'assertKnownTier'>,
  /** Growth's hooks for supplier invites (supplier-invites.md §3). */
  invites: Pick<TradePorts, 'applied' | 'invitedBy'> = {},
  /** Approval policies (adaptability.md §6.2): more approvers before a vendor is verified. */
  approvals?: ApprovalGate,
) {
  const { db, clock } = store;

  /** I4: checks at the source whatever changed since the stored application. */
  async function verifyAtSource(app: Application, existing: Party | undefined) {
    const now = clock.now();
    const panChanged =
      !existing?.panVerifiedAt || existing.pan !== app.pan || existing.legalName !== app.legalName;
    const gstinChanged =
      app.gstin !== null && (!existing?.gstinVerifiedAt || existing.gstin !== app.gstin);
    try {
      const pan = panChanged ? await provider.verifyPan(app.pan, app.legalName) : undefined;
      if (pan && !pan.valid)
        throw new AppError('PAN_INVALID', 422, 'This PAN could not be verified.');
      const gst = gstinChanged && app.gstin ? await provider.verifyGstin(app.gstin) : undefined;
      if (gst && gst.status !== 'active') {
        const state = gst.status.replace('_', ' ');
        throw new AppError('GSTIN_NOT_ACTIVE', 422, `This GSTIN is ${state} on the GST portal.`);
      }
      return {
        ...(pan ? { panVerifiedAt: now, panNameMatch: pan.nameMatch } : {}),
        ...(gst ? { gstinVerifiedAt: now, gstStateCode: gst.stateCode } : {}),
        ...(app.gstin === null ? { gstinVerifiedAt: null, gstStateCode: null } : {}),
      };
    } catch (error) {
      if (error instanceof VerificationUnavailableError) throw unavailable();
      throw error;
    }
  }

  /**
   * Inserts or updates under the party lock, re-checking I5 against the locked row. The PAN is
   * sealed. Changing the details Payments was onboarded with makes the payout account `outdated`
   * (SVC-17): Payments then pays the old sub-merchant nothing new, and it is replaced later.
   */
  async function write(
    orgId: string,
    app: Application,
    verified: object,
    actor: Actor,
    within?: (tx: Tx) => Promise<void>,
  ) {
    const now = clock.now();
    const { pan, ...plain } = app;
    const columns = {
      ...plain,
      ...store.sealPan(pan),
      trades: [...app.trades],
      servicePincodes: [...app.servicePincodes],
      ...verified,
      updatedAt: now,
    };
    const aggregate = { type: 'network_party', id: orgId };
    return db.transaction(async (tx) => {
      const current = await store.tryLock(tx, orgId);
      if (current && isLocked(current, app)) {
        throw new AppError('PARTY_LOCKED', 409, 'The application left draft meanwhile.');
      }
      const changed =
        current && current.payoutStatus !== 'none' ? changedPayoutFields(current, app) : [];
      // Unchecked until Payments hears of it (payouts.ts `afterOutdated`, `refreshPayouts`).
      const outdated = { payoutStatus: 'outdated' as const, payoutCheckedAt: null };
      const [row] = current
        ? await tx
            .update(networkParties)
            .set({ ...columns, ...(changed.length > 0 ? outdated : {}) })
            .where(eq(networkParties.orgId, orgId))
            .returning()
        : await tx
            .insert(networkParties)
            .values({
              orgId,
              status: 'draft',
              createdBy: actor.id ?? actor.type,
              createdAt: now,
              ...columns,
            })
            .returning();
      const party = store.toParty(row!);
      const action = current ? 'network.party.updated' : 'network.party.created';
      await store.audit(tx, actor, action, aggregate, auditView(party));
      if (current && changed.length > 0) {
        const after = { from: current.payoutStatus, fields: changed };
        await store.audit(tx, actor, 'network.payout_account.outdated', aggregate, after);
      }
      // What must commit with the application, e.g. its WhatsApp draft applied (W2).
      await within?.(tx);
      return party;
    });
  }

  return {
    async detail(orgId: string) {
      const party = await store.find(orgId);
      if (!party) throw partyNotFound();
      const [checks, memberChecks] = await Promise.all([
        store.checksOf(orgId),
        store.checksOf(orgId, db, 'member'),
      ]);
      // Members' own checks never decide the business's eligibility (T4); Ops reviews them here.
      return {
        party,
        checks,
        memberChecks,
        reasons: ineligibleReasons(party, checks, clock.now()),
      };
    },

    /**
     * A registered party's legal name, GSTIN and registered address in one line (adaptability.md
     * §4.4.1, R3-18): the recipient's details on {Brand}'s e-invoice to it, which Payments reads
     * when it registers one. Null for an unknown party, or one without a GSTIN or an address.
     */
    async registration(
      orgId: string,
    ): Promise<{ legalName: string; gstin: string; address: string } | null> {
      const party = await store.find(orgId);
      if (!party?.gstin || !party.registeredAddress) return null;
      return {
        legalName: party.legalName,
        gstin: party.gstin,
        address: formatAddress(party.registeredAddress),
      };
    },

    /** I2, for Projects and Commerce: may this organisation get work now? */
    async eligibility(orgId: string): Promise<{ eligible: boolean; reasons: IneligibleReason[] }> {
      const party = await store.find(orgId);
      const reasons: IneligibleReason[] = party
        ? ineligibleReasons(party, await store.checksOf(orgId), clock.now())
        : ['not_verified'];
      return { eligible: reasons.length === 0, reasons };
    },

    /**
     * Projects' matching (projects.md P2): verified vendors with this trade serving this
     * pincode, each with its eligibility (I2) and its stated capacity. Work in a trade that is not
     * house-keeping goes to registered vendors only, whatever the trade was when they took it
     * (services-and-pages.md S2: a trade can be reclassified after vendors have it).
     */
    async candidates(trade: string, pincode: string) {
      const houseKeeping = (await readTradeBook(db)).get(trade)?.houseKeeping === true;
      const parties = await db
        .select()
        .from(networkParties)
        .where(
          and(
            eq(networkParties.kind, 'vendor'),
            eq(networkParties.status, 'verified'),
            sql`${trade} = any(${networkParties.trades})`,
            sql`${pincode} = any(${networkParties.servicePincodes})`,
            houseKeeping ? undefined : eq(networkParties.gstClassification, 'registered'),
          ),
        )
        .orderBy(asc(networkParties.verifiedAt));
      const now = clock.now();
      return Promise.all(
        parties.map(async (party) => ({
          orgId: party.orgId,
          name: party.legalName,
          maxConcurrentJobs: party.maxConcurrentJobs,
          verifiedAt: party.verifiedAt,
          reasons: ineligibleReasons(party, await store.checksOf(party.orgId), now),
        })),
      );
    },

    /** Ops warn a vendor or seller (ops-operations.md §2); audited, never edited. */
    async warn(orgId: string, input: { reason: WarningReason; note: string }, actor: Actor) {
      return db.transaction(async (tx) => {
        await store.lock(tx, orgId);
        const [row] = await tx
          .insert(networkWarnings)
          .values({
            id: newId('nwn'),
            orgId,
            reason: input.reason,
            note: input.note,
            createdBy: actor.id ?? 'system',
            createdAt: clock.now(),
          })
          .returning();
        await store.audit(
          tx,
          actor,
          'network.warning.issued',
          { type: 'network_party', id: orgId },
          { warningId: row!.id, reason: input.reason },
        );
        return row!;
      });
    },

    /** A party's warnings, newest first. */
    warnings: (orgId: string) =>
      db
        .select()
        .from(networkWarnings)
        .where(eq(networkWarnings.orgId, orgId))
        .orderBy(desc(networkWarnings.createdAt)),

    /** The names customers see for vendors (their legal names). */
    async names(orgIds: readonly string[]): Promise<Map<string, string>> {
      if (orgIds.length === 0) return new Map();
      const rows = await db
        .select({ orgId: networkParties.orgId, name: networkParties.legalName })
        .from(networkParties)
        .where(inArray(networkParties.orgId, [...orgIds]));
      return new Map(rows.map((r) => [r.orgId, r.name]));
    },

    /**
     * What a customer is shown of each vendor or seller before choosing it (consumer-protection-
     * 2026.md CP1, CP3): its GSTIN when registered, its Udyam number and its own customer care,
     * each null when not given. Unknown organisations are left out.
     */
    async disclosures(orgIds: readonly string[]): Promise<Map<string, PartyDisclosure>> {
      if (orgIds.length === 0) return new Map();
      const rows = await db
        .select({
          orgId: networkParties.orgId,
          gstClassification: networkParties.gstClassification,
          gstin: networkParties.gstin,
          udyamNumber: networkParties.udyamNumber,
          carePhone: networkParties.carePhone,
          careEmail: networkParties.careEmail,
        })
        .from(networkParties)
        .where(inArray(networkParties.orgId, [...new Set(orgIds)]));
      return new Map(
        rows.map((r) => [
          r.orgId,
          {
            gstin: r.gstClassification === 'registered' ? r.gstin : null,
            udyamNumber: r.udyamNumber,
            carePhone: r.carePhone,
            careEmail: r.careEmail,
          },
        ]),
      );
    },

    /** The PAN is matched by its keyed hash, as it is sealed. */
    async list(filter: {
      status?: PartyStatus | undefined;
      kind?: PartyKind | undefined;
      /** Part of the legal name, or the exact GSTIN or PAN (ops-operations.md §4.4). */
      q?: string | undefined;
    }): Promise<(Party & { invitedBy: string | null })[]> {
      const q = filter.q?.trim();
      // shortcut: the oldest 200 first, enough for one city's queue; page it when it is not.
      const rows = await db
        .select()
        .from(networkParties)
        .where(
          and(
            filter.status ? eq(networkParties.status, filter.status) : undefined,
            filter.kind ? eq(networkParties.kind, filter.kind) : undefined,
            q
              ? or(
                  ilike(networkParties.legalName, `%${q.replace(/[\\%_]/g, '\\$&')}%`),
                  eq(networkParties.gstin, q.toUpperCase()),
                  eq(networkParties.panHash, store.panHash(q)),
                )
              : undefined,
          ),
        )
        .orderBy(asc(networkParties.updatedAt))
        .limit(LIST_LIMIT);
      // V5 (supplier-invites.md): applications a seller invited come first, marked.
      const parties = rows.map(store.toParty);
      const invited = (await invites.invitedBy?.(parties.map((p) => p.orgId))) ?? new Map();
      return parties
        .map((party) => ({ ...party, invitedBy: invited.get(party.orgId) ?? null }))
        .sort((a, b) => Number(b.invitedBy !== null) - Number(a.invitedBy !== null));
    },

    /** Creates or updates the application (I3–I5); a changed PAN or GSTIN is re-verified. */
    /**
     * Saves the application; `options.within` runs in its transaction, after the write, so what
     * it does commits with the application or neither does.
     */
    async save(
      orgId: string,
      kind: PartyKind,
      input: ApplicationInput,
      actor: Actor,
      options: { within?: ((tx: Tx) => Promise<void>) | undefined } = {},
    ) {
      const existing = await store.find(orgId);
      if (existing && existing.kind !== kind) {
        throw new AppError(
          'PARTY_KIND_MISMATCH',
          409,
          `This organisation applied as a ${existing.kind}.`,
        );
      }
      const app = toApplication(kind, input, existing, clock.now());
      const trades = tradesFor(await readTradeBook(db), existing?.trades ?? []);
      const problems = applicationProblems(
        app,
        trades,
        {
          maxTrades: store.settings.at(MAX_TRADES),
          maxPincodes: store.settings.at(MAX_SERVICE_PINCODES),
        },
        gstStates(store.settings),
      );
      if (problems.length > 0) {
        const message = problems[0]?.message ?? 'The application is invalid.';
        throw new AppError('APPLICATION_INVALID', 422, message, { problems });
      }
      if (existing && isLocked(existing, app)) {
        throw new AppError(
          'PARTY_LOCKED',
          409,
          'Business details change only while the application is a draft; ask Ops to return it.',
        );
      }
      const verified = await verifyAtSource(app, existing);
      try {
        const party = await write(orgId, app, verified, actor, options.within);
        await payouts.afterOutdated(party);
        // A supplier's invitee applied: the attribution names the business (supplier-invites.md).
        if (kind === 'trade_buyer' && actor.type === 'user' && actor.id) {
          await invites.applied?.(actor.id, orgId).catch(() => undefined);
        }
        return party;
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        throw new AppError('CONFLICT', 409, 'This application was created meanwhile; reload it.');
      }
    },

    async submit(orgId: string, actor: Actor): Promise<Party> {
      return db.transaction(async (tx) => {
        const party = await store.lock(tx, orgId);
        PARTY.assert(party.status, 'in_review');
        const missing: string[] = [];
        if (!party.panVerifiedAt) missing.push('pan');
        const registered = party.gstClassification === 'registered';
        if (registered && !party.gstinVerifiedAt) missing.push('gstin');
        // Rule 46: the platform issues invoices in its name with this address (C8).
        if (registered && !party.registeredAddress) missing.push('registeredAddress');
        const declares = party.kind === 'vendor' && !registered;
        if (declares && party.turnoverDeclaredFy !== financialYear(clock.now())) {
          missing.push('turnoverDeclaration');
        }
        // S2: a trade reclassified since the vendor saved its application is checked again.
        if (declares) {
          const book = await readTradeBook(tx);
          if (party.trades.some((t) => book.get(t)?.houseKeeping !== true)) missing.push('trades');
        }
        // CP1, CP2: the party's own care contact, and an unregistered vendor's address, when the
        // setting asks for them (off as shipped).
        missing.push(...disclosureMissing(party, store.settings.at(REQUIRE_CARE_CONTACT)));
        if (party.kind === 'vendor') {
          const checks = await store.checksOf(orgId, tx);
          const started = checks.some((c) => c.status !== 'failed' && c.status !== 'withdrawn');
          if (!started) missing.push('backgroundCheck');
        }
        if (missing.length > 0) {
          const message = `Complete these first: ${missing.join(', ')}.`;
          throw new AppError('APPLICATION_INCOMPLETE', 422, message, { missing });
        }
        const submittedBy = actor.id ?? actor.type;
        return store.transition(tx, party, 'in_review', null, actor, { submittedBy });
      });
    },

    /**
     * Ops' decision. Approving takes someone other than the creator or submitter (SVC-8), and a
     * PAN whose name does not match the legal name needs an explicit, audited override.
     */
    async decide(
      orgId: string,
      decision: Decision,
      note: string,
      actor: Actor,
      options: DecisionOptions = {},
    ): Promise<Party> {
      return db.transaction(async (tx) => {
        const party = await store.lock(tx, orgId);
        const { to, from } = DECISIONS[decision];
        if (from && party.status !== from) {
          const details = { from: party.status, decision };
          const message = `Cannot ${decision} a ${party.status} party.`;
          throw new AppError('INVALID_TRANSITION', 409, message, details);
        }
        if (decision === 'approve') assertSecondPerson(party, actor);
        if (to === 'verified') {
          const checks = await store.checksOf(orgId, tx);
          const reasons = verificationReasons(party, checks, clock.now());
          if (reasons.length > 0) {
            const message = `Cannot verify yet: ${reasons.join(', ')}.`;
            throw new AppError('NOT_ELIGIBLE', 422, message, { reasons });
          }
        }
        if (decision === 'approve' && party.kind === 'vendor') {
          // §6.2: a policy may want more approvers after Ops' own decision; SVC-8's people
          // (whoever created or submitted the application) decide no step, whatever it says.
          await approvals?.gate(tx, {
            process: VENDOR_ACTIVATE,
            subjectId: orgId,
            stamp: approvalStamp(VENDOR_ACTIVATE.process, orgId, party.updatedAt, note, options),
            payload: { orgId, note, options: { ...options } },
            facts: {
              trades: party.trades,
              city: party.registeredAddress?.city ?? null,
              pincode: party.registeredAddress?.pincode ?? null,
              custom: party.custom,
            },
            requestedBy: actor.id ?? actor.type,
            excluded: [party.createdBy, party.submittedBy].filter((id): id is string => !!id),
            requestId: actor.requestId,
          });
        }
        const tier = decision === 'approve' ? options.tradeTier : undefined;
        if (tier !== undefined) {
          if (party.kind !== 'trade_buyer') {
            throw new AppError('TIER_NOT_ALLOWED', 422, 'Only a trade buyer gets a tier here.');
          }
          if (tier !== null) await trade.assertKnownTier(tier);
        }
        // T2: a tier given (or taken away) on approval is recorded like any tier change.
        const tierChanged = tier !== undefined && tier !== party.tradeTier;
        if (decision === 'approve' && party.panNameMatch === false) {
          const reason = options.panNameOverride?.reason;
          if (!reason) {
            const message = 'The name on the PAN does not match; approve with an override reason.';
            throw new AppError('PAN_NAME_MISMATCH', 422, message);
          }
          const aggregate = { type: 'network_party', id: orgId };
          await store.audit(tx, actor, 'network.party.pan_name_overridden', aggregate, { reason });
        }
        const updated = await store.transition(
          tx,
          party,
          to,
          note,
          actor,
          tierChanged ? { tradeTier: tier, tradeTierNote: note } : {},
        );
        if (tierChanged) {
          const aggregate = { type: 'network_party', id: orgId };
          await store.audit(tx, actor, 'network.party.tier_changed', aggregate, {
            from: party.tradeTier,
            to: tier,
          });
        }
        return updated;
      });
    },
  };
}

/** Without Media, a draft takes no documents. */
const noDraftMedia: DraftMedia = {
  ingest: () =>
    Promise.reject(new AppError('MEDIA_UNAVAILABLE', 503, 'Documents are unavailable.')),
  assignOwner: async () => 0,
};

export function createNetworkService(deps: {
  db: Db;
  clock: Clock;
  /** The environment's verification provider. */
  provider: VerificationProvider;
  /**
   * The verification providers from the console (adaptability.md §8): new checks go to the
   * instance taking new work, started ones finish on theirs. Unset: the provider above alone.
   */
  providers?: ProviderSet<VerificationProvider> | undefined;
  payouts: PayoutGateway;
  /** Seal the PAN, findings and review notes, and hash the PAN for search (SVC-13). */
  keys: NetworkKeys;
  /** Payments' payee reads and links for Pro (pro-app.md §4); unavailable when not given. */
  money?: MoneyGateway | undefined;
  /** Media and Projects, for the profile and the public page (pro-app.md V7). */
  ports?: NetworkPorts | undefined;
  /** Pricing's tiers and Commerce's purchases for trade accounts (trade-accounts.md §6). */
  trade?: TradePorts | undefined;
  /** Identity's members and Projects' vendor, for a site's supervisor (pro-team.md T5). */
  team?: TeamPorts | undefined;
  /** The settings register (configuration.md S3); the shipped defaults when not given. */
  settings?: SettingsReader | undefined;
  /** Media for WhatsApp drafts' documents (whatsapp-onboarding.md W6); refused when not given. */
  draftMedia?: DraftMedia | undefined;
  /** Catalogue's brands and Pricing's B2B lists for the supply chain (supply-chain.md §6). */
  supply?: SupplyPorts | undefined;
  /** Media's letter files for brand-authorisation letters (buyer-extras.md DL8, FG-13). */
  brandLetters?: BrandLetterPorts | undefined;
  /** Approval policies (adaptability.md §6.2); none gate a decision when not given. */
  approvals?: ApprovalGate | undefined;
  /** Catalogue's services and Media's KYC documents for licences (TC-06); none when not given. */
  licences?: LicencePorts | undefined;
}) {
  const store = createStore(deps);
  const drafts = createOnboardingDrafts({
    db: deps.db,
    clock: deps.clock,
    keys: deps.keys,
    media: deps.draftMedia ?? noDraftMedia,
  });
  const providers =
    deps.providers ?? staticProviderSet('verification', deps.provider, (p) => p.name);
  // PAN and GSTIN answers leave nothing in flight: each goes to the instance taking new work.
  const current = deps.providers
    ? switchingProvider(providers, unavailableVerification())
    : deps.provider;
  const checks = createCheckService(store, providers, deps.team ?? noTeamPorts);
  const payouts = createPayoutService(store, deps.payouts);
  const supply = createSupplyService(store, deps.supply ?? noSupplyPorts);
  const trade = createTradeService(store, deps.trade ?? noTradePorts, supply.dealerSellers);
  const authority = createInvoicingAuthority(store);
  return {
    ...createPartyService(store, current, payouts, trade, deps.trade, deps.approvals),
    ...createVendorTrades(store),
    ...trade,
    ...checks,
    ...createTeamService(store, deps.team ?? noTeamPorts),
    ...createCrewService(store),
    // TC-08: the written authority to issue a vendor's tax invoices on its behalf (FG-06: sellers').
    ...authority,
    // FG-06: a supplier's turnover band, and whether its documents need an IRN.
    ...createSupplierEinvoicing(store, authority),
    // TC-06: the licences each service line requires of its vendors.
    ...createLicences(store, deps.licences ?? noLicencePorts),
    ...payouts,
    /** Applications started on WhatsApp (whatsapp-onboarding.md §3.3). */
    drafts,
    ...createMoneyService(store, deps.money ?? unavailableMoneyGateway()),
    /** Brands, their authorisations and restricted lines (docs/design/supply-chain.md). */
    supply,
    /** Brand-authorisation letters (docs/design/buyer-extras.md DL8–DL10, FG-13). */
    brandLetters: createBrandLetters(store, deps.brandLetters ?? noBrandLetterPorts),
    ...createProfileService(
      store,
      deps.ports ?? {
        portfolioPhotos: async () => [],
        completedProjects: async () => 0,
        reviews: async () => ({ count: 0, average: null, stars: [0, 0, 0, 0, 0], latest: [] }),
        styles: async () => [],
        badges: async () => [],
      },
    ),

    /**
     * The jobs loop (runUntilAborted): check results, lapsed checks and payout accounts. Counts
     * only changes, so the loop idles while results are outstanding; one failing part does not
     * stop the other.
     */
    async poll(): Promise<number> {
      const results = await Promise.allSettled([
        checks.pollChecks(),
        payouts.refreshPayouts(),
        drafts.expire(),
        drafts.settleDocuments(),
      ]);
      const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (failed) throw failed.reason;
      return results.reduce((sum, r) => sum + (r.status === 'fulfilled' ? r.value : 0), 0);
    },
  };
}

export type NetworkService = ReturnType<typeof createNetworkService>;
