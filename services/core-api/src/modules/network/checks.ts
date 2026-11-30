// Background checks (docs/design/network.md §3, §6, D17): consent first (I1), the provider call,
// results by polling, Ops' review of adverse findings, DPDP withdrawal and yearly expiry.
import { AppError, newId } from '@platform/kernel';
import type { ProviderSet, Selected } from '@platform/kernel/providers';
import { and, asc, eq, gt, inArray, isNotNull, lt, ne, notExists, or, sql } from 'drizzle-orm';
import {
  SubjectNotConfirmedError,
  VerificationUnavailableError,
  type BackgroundSubject,
  type VerificationProvider,
} from './provider';
import { checkedIdNumber } from './id-types';
import { backgroundReasons } from './rules';
import { CHECK_LOST_DAYS, CHECK_RECHECK_DAYS, CHECK_VALID_DAYS, CHECKS_PER_YEAR } from './settings';
import { backgroundChecks, networkParties, type CheckScope, type ReviewOutcome } from './schema';
import { boundChecks, type TeamPorts } from './team';
import {
  isUniqueViolation,
  partyNotFound,
  SYSTEM,
  unavailable,
  type Actor,
  type BackgroundCheck,
  type Party,
  type Store,
} from './store';

/** The notice the subject reads before consenting; new wording gets a new version. */
export const BACKGROUND_NOTICE_VERSION = 'bgv-2026-10';
const DAY_MS = 86_400_000;
const POLL_BATCH = 50;
/** A start that never reached `pending` (a restart mid-call) frees the party after this. */
const STALE_REQUEST_MS = 10 * 60_000;
/** A proprietor's PAN is the party's own, so it ties the subject to the application. */
const PERSONAL_PAN = new Set(['individual', 'proprietorship']);
/** A person's PAN: its fourth letter, the holder type, is P (I4). */
const PERSON_PAN = /^[A-Z]{3}P[A-Z]\d{4}[A-Z]$/;

const subjectMismatch = (message: string) => new AppError('SUBJECT_MISMATCH', 422, message);

type Result = { status: 'clear' | 'adverse'; findings?: string | undefined };

export function createCheckService(
  store: Store,
  /**
   * The verification providers (adaptability.md §8): a check starts with the instance taking new
   * work and its result is asked of that same instance, whatever is switched meanwhile.
   */
  providers: ProviderSet<VerificationProvider>,
  team: Pick<TeamPorts, 'phoneOf'>,
) {
  const { db, clock, settings } = store;
  // A check's life, the recheck window, the yearly limit and when a pending check is lost (S3).
  const validMs = () => settings.at(CHECK_VALID_DAYS) * DAY_MS;

  /** One open check at a time, none while the current one has a month or more, at most yearly. */
  function assertCanStart(party: Party, checks: BackgroundCheck[], now: Date) {
    if (party.kind !== 'vendor') {
      throw new AppError('CHECK_NOT_APPLICABLE', 422, 'Background checks are for vendors.');
    }
    if (checks.some((c) => c.status === 'requested' || c.status === 'pending')) {
      throw new AppError('CHECK_IN_PROGRESS', 409, 'A background check is already running.');
    }
    const latest = checks.find((c) => c.status === 'clear' || c.status === 'adverse');
    const valid = backgroundReasons(boundChecks(checks), now).length === 0;
    if (
      valid &&
      latest?.validUntil &&
      latest.validUntil.getTime() - now.getTime() > settings.at(CHECK_RECHECK_DAYS) * DAY_MS
    ) {
      const until = latest.validUntil.toISOString().slice(0, 10);
      throw new AppError('CHECK_NOT_DUE', 409, `The current check is valid until ${until}.`);
    }
    // Checks sent to the provider in any twelve months; withdrawing does not reset it.
    const yearAgo = now.getTime() - 365 * DAY_MS;
    const sent = checks.filter((c) => c.providerRef && c.createdAt.getTime() > yearAgo);
    if (sent.length >= settings.at(CHECKS_PER_YEAR)) {
      const message = 'The yearly limit of background checks is reached; contact support.';
      throw new AppError('CHECK_LIMIT', 429, message);
    }
  }

  /** The subject's PAN, upper case, or null when they gave another ID. */
  const panOf = (subject: BackgroundSubject) =>
    subject.idType === 'pan' ? subject.idNumber.toUpperCase() : null;

  /**
   * I1 for every business type (SVC-16), before consent: a proprietor gives the application's own
   * PAN, so the check is on the proprietor; any PAN given is a person's, not a business's.
   */
  function assertSubject(party: Party, subject: BackgroundSubject, scope: CheckScope) {
    const pan = panOf(subject);
    if (scope === 'party' && PERSONAL_PAN.has(party.businessType) && pan !== party.pan) {
      throw subjectMismatch('The check is on the proprietor: give the PAN on this application.');
    }
    if (pan !== null && !PERSON_PAN.test(pan)) {
      throw subjectMismatch('Give your own PAN, not a business’s.');
    }
  }

  /**
   * After consent (I1): a PAN given must be issued in the subject's name at the source, which ties
   * the name to the ID. A firm's owner giving another ID is bound by the provider's own consent
   * step with the person named (D17 procurement).
   */
  async function verifySubjectName(subject: BackgroundSubject, provider: VerificationProvider) {
    const pan = panOf(subject);
    if (pan === null) return;
    const result = await provider.verifyPan(pan, subject.fullName);
    if (!result.valid || !result.nameMatch) {
      throw subjectMismatch('This PAN is not issued in the name given: the check is on you.');
    }
  }

  /** I1: the consent record commits before anything reaches the provider. */
  async function recordConsent(
    id: string,
    orgId: string,
    subjectUserId: string,
    noticeVersion: string,
    actor: Actor,
    scope: CheckScope,
    chosen: Selected<VerificationProvider>,
  ) {
    const now = clock.now();
    try {
      await db.transaction(async (tx) => {
        await tx.insert(backgroundChecks).values({
          id,
          orgId,
          subjectUserId,
          scope,
          noticeVersion,
          consentedAt: now,
          provider: chosen.provider.name,
          providerInstance: chosen.instance,
          status: 'requested',
          createdAt: now,
          updatedAt: now,
        });
        const after = { orgId, subjectUserId, noticeVersion, scope };
        await store.audit(
          tx,
          actor,
          'network.background_check.consented',
          { type: 'background_check', id },
          after,
        );
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw new AppError('CHECK_IN_PROGRESS', 409, 'A background check is already running.');
    }
    return now;
  }

  /**
   * Records a result; an adverse re-check of the business suspends a verified vendor until Ops
   * reviews it. A member's result is theirs alone (pro-team.md T4).
   */
  async function recordResult(
    check: { id: string; orgId: string; scope: CheckScope; subjectUserId: string },
    result: Result,
  ): Promise<number> {
    return db.transaction(async (tx) => {
      const party = await store.lock(tx, check.orgId);
      const [current] = await tx
        .select()
        .from(backgroundChecks)
        .where(eq(backgroundChecks.id, check.id))
        .for('update');
      if (current?.status !== 'pending') return 0; // withdrawn or recorded meanwhile
      const now = clock.now();
      // I6: a newer result erases older findings of the same checks; the outcomes stay.
      await tx
        .update(backgroundChecks)
        .set({ findingsEnc: null, reviewNoteEnc: null, updatedAt: now })
        .where(
          and(
            eq(backgroundChecks.orgId, check.orgId),
            eq(backgroundChecks.scope, check.scope),
            check.scope === 'member'
              ? eq(backgroundChecks.subjectUserId, check.subjectUserId)
              : undefined,
            ne(backgroundChecks.id, check.id),
            or(isNotNull(backgroundChecks.findingsEnc), isNotNull(backgroundChecks.reviewNoteEnc)),
          ),
        );
      const adverse = result.status === 'adverse';
      await tx
        .update(backgroundChecks)
        .set({
          status: result.status,
          findingsEnc: adverse
            ? store.seal(result.findings ?? 'Adverse result, no summary.')
            : null,
          completedAt: now,
          validUntil: new Date(now.getTime() + validMs()),
          updatedAt: now,
        })
        .where(eq(backgroundChecks.id, check.id));
      const aggregate = { type: 'background_check', id: check.id };
      await store.audit(tx, SYSTEM, 'network.background_check.completed', aggregate, {
        orgId: check.orgId,
        status: result.status,
      });
      if (adverse && check.scope === 'party' && party.status === 'verified') {
        const note = 'A background re-check came back adverse; Ops reviews it.';
        await store.transition(tx, party, 'suspended', note, SYSTEM);
      }
      return 1;
    });
  }

  /** Fails checks stuck in `requested` or never answered, so the party can start another. */
  async function failStale(): Promise<number> {
    const now = clock.now().getTime();
    const isStale = or(
      and(
        eq(backgroundChecks.status, 'requested'),
        lt(backgroundChecks.createdAt, new Date(now - STALE_REQUEST_MS)),
      ),
      and(
        eq(backgroundChecks.status, 'pending'),
        lt(backgroundChecks.createdAt, new Date(now - settings.at(CHECK_LOST_DAYS) * DAY_MS)),
      ),
    );
    const stale = await db
      .select({ id: backgroundChecks.id, orgId: backgroundChecks.orgId })
      .from(backgroundChecks)
      .where(isStale)
      .limit(POLL_BATCH);
    let failed = 0;
    for (const check of stale) {
      failed += await db.transaction(async (tx) => {
        await store.lock(tx, check.orgId);
        const rows = await tx
          .update(backgroundChecks)
          .set({ status: 'failed', updatedAt: clock.now() })
          .where(and(eq(backgroundChecks.id, check.id), isStale))
          .returning({ id: backgroundChecks.id });
        if (rows.length === 0) return 0;
        const aggregate = { type: 'background_check', id: check.id };
        await store.audit(tx, SYSTEM, 'network.background_check.failed', aggregate, {
          reason: 'stale',
        });
        return 1;
      });
    }
    return failed;
  }

  /** Verified vendors with no check valid now are suspended until a new one clears. */
  async function suspendExpired(): Promise<number> {
    const now = clock.now();
    const validCheck = db
      .select({ one: sql`1` })
      .from(backgroundChecks)
      .where(
        and(
          eq(backgroundChecks.orgId, networkParties.orgId),
          eq(backgroundChecks.scope, 'party'),
          gt(backgroundChecks.validUntil, now),
          or(
            eq(backgroundChecks.status, 'clear'),
            and(
              eq(backgroundChecks.status, 'adverse'),
              eq(backgroundChecks.reviewOutcome, 'cleared'),
            ),
          ),
        ),
      );
    const due = await db
      .select({ orgId: networkParties.orgId })
      .from(networkParties)
      .where(
        and(
          eq(networkParties.status, 'verified'),
          eq(networkParties.kind, 'vendor'),
          notExists(validCheck),
        ),
      )
      .limit(POLL_BATCH);
    let suspended = 0;
    for (const { orgId } of due) {
      suspended += await db.transaction(async (tx) => {
        const party = await store.lock(tx, orgId);
        if (party.status !== 'verified') return 0;
        if (backgroundReasons(await store.checksOf(orgId, tx), clock.now()).length === 0) return 0;
        const note = 'The background check expired; start a new one.';
        await store.transition(tx, party, 'suspended', note, SYSTEM);
        return 1;
      });
    }
    return suspended;
  }

  return {
    /** I1: the subject is the signed-in user; their consent is stored before the call. */
    async startCheck(
      orgId: string,
      input: {
        subjectUserId: string;
        subject: BackgroundSubject;
        noticeVersion: string;
        /** A member checks themselves (pro-team.md T4); the business's own check by default. */
        scope?: CheckScope | undefined;
      },
      actor: Actor,
    ): Promise<BackgroundCheck> {
      if (input.noticeVersion !== BACKGROUND_NOTICE_VERSION) {
        throw new AppError('NOTICE_OUTDATED', 409, 'Read the current notice and consent again.');
      }
      const scope = input.scope ?? 'party';
      const party = await store.find(orgId);
      if (!party) throw partyNotFound();
      const checks =
        scope === 'party'
          ? await store.checksOf(orgId)
          : await store.subjectChecksOf(orgId, input.subjectUserId, 'member');
      assertCanStart(party, checks, clock.now());
      // I1a (TC-04): the ID the setting allows, never a full Aadhaar number, before any consent.
      const subject: BackgroundSubject = {
        ...input.subject,
        idNumber: checkedIdNumber(settings, input.subject.idType, input.subject.idNumber),
      };
      assertSubject(party, subject, scope);
      // T4: the provider's consent step goes to the member's own verified phone, which binds them.
      const phone = scope === 'member' ? await team.phoneOf(input.subjectUserId) : undefined;
      if (phone === null) {
        const message =
          'Verify a phone number on your account first: the check is confirmed there.';
        throw new AppError('PHONE_REQUIRED', 422, message);
      }
      const id = newId('bgc');
      // §8: the instance taking new work now; the check keeps it until its result.
      const chosen = providers.current({ key: id });
      if (!chosen) throw unavailable();
      const consentedAt = await recordConsent(
        id,
        orgId,
        input.subjectUserId,
        input.noticeVersion,
        actor,
        scope,
        chosen,
      );
      const stillRequested = and(
        eq(backgroundChecks.id, id),
        eq(backgroundChecks.status, 'requested'),
      );
      try {
        await verifySubjectName(subject, chosen.provider);
        const { providerRef } = await chosen.provider.startBackgroundCheck({
          checkId: id,
          subject,
          consent: { noticeVersion: input.noticeVersion, consentedAt, phone },
        });
        const now = clock.now();
        const [row] = await db
          .update(backgroundChecks)
          .set({
            status: 'pending',
            providerRef,
            subjectBoundAt: phone ? now : null,
            updatedAt: now,
          })
          .where(stillRequested)
          .returning();
        if (!row) throw new AppError('CONFLICT', 409, 'Consent was withdrawn meanwhile.');
        return store.toCheck(row);
      } catch (error) {
        await db
          .update(backgroundChecks)
          .set({ status: 'failed', updatedAt: clock.now() })
          .where(stillRequested);
        if (error instanceof VerificationUnavailableError) throw unavailable();
        if (error instanceof SubjectNotConfirmedError) {
          throw subjectMismatch('The check is on you: give your own ID, confirmed on your phone.');
        }
        throw error;
      }
    },

    /** DPDP withdrawal: every check stops counting, findings go, a verified vendor is suspended. */
    async withdrawConsent(orgId: string, actor: Actor): Promise<Party> {
      return db.transaction(async (tx) => {
        const party = await store.lock(tx, orgId);
        const now = clock.now();
        const withdrawn = await tx
          .update(backgroundChecks)
          .set({
            status: 'withdrawn',
            consentWithdrawnAt: now,
            findingsEnc: null,
            reviewNoteEnc: null,
            updatedAt: now,
          })
          .where(
            and(
              eq(backgroundChecks.orgId, orgId),
              eq(backgroundChecks.scope, 'party'),
              ne(backgroundChecks.status, 'withdrawn'),
            ),
          )
          .returning({ id: backgroundChecks.id });
        if (withdrawn.length === 0) {
          throw new AppError('NOT_FOUND', 404, 'There is no consent to withdraw.');
        }
        const aggregate = { type: 'network_party', id: orgId };
        await store.audit(tx, actor, 'network.background_check.consent_withdrawn', aggregate, {
          checks: withdrawn.map((c) => c.id),
        });
        if (party.status !== 'verified') return party;
        const note = 'Background-check consent was withdrawn.';
        return store.transition(tx, party, 'suspended', note, actor);
      });
    },

    /** DPDP withdrawal of a member's own checks (pro-team.md T4); the business is untouched. */
    async withdrawMemberConsent(orgId: string, subjectUserId: string, actor: Actor) {
      const now = clock.now();
      await db.transaction(async (tx) => {
        await store.lock(tx, orgId);
        const withdrawn = await tx
          .update(backgroundChecks)
          .set({
            status: 'withdrawn',
            consentWithdrawnAt: now,
            findingsEnc: null,
            reviewNoteEnc: null,
            updatedAt: now,
          })
          .where(
            and(
              eq(backgroundChecks.orgId, orgId),
              eq(backgroundChecks.subjectUserId, subjectUserId),
              eq(backgroundChecks.scope, 'member'),
              ne(backgroundChecks.status, 'withdrawn'),
            ),
          )
          .returning({ id: backgroundChecks.id });
        if (withdrawn.length === 0) {
          throw new AppError('NOT_FOUND', 404, 'There is no consent to withdraw.');
        }
        const aggregate = { type: 'network_party', id: orgId };
        await store.audit(tx, actor, 'network.background_check.consent_withdrawn', aggregate, {
          checks: withdrawn.map((c) => c.id),
          scope: 'member',
        });
      });
    },

    /** Ops clears or upholds an adverse finding (I2); clearing lets Ops verify or reinstate. */
    async reviewCheck(checkId: string, outcome: ReviewOutcome, note: string, actor: Actor) {
      const [found] = await db
        .select({ orgId: backgroundChecks.orgId })
        .from(backgroundChecks)
        .where(eq(backgroundChecks.id, checkId));
      if (!found) throw new AppError('NOT_FOUND', 404, 'No such background check.');
      return db.transaction(async (tx) => {
        await store.lock(tx, found.orgId);
        const [check] = await tx
          .select()
          .from(backgroundChecks)
          .where(eq(backgroundChecks.id, checkId))
          .for('update');
        if (check?.status !== 'adverse' || check.reviewOutcome) {
          const message = 'Only an unreviewed adverse result can be reviewed.';
          throw new AppError('INVALID_TRANSITION', 409, message);
        }
        const now = clock.now();
        const [row] = await tx
          .update(backgroundChecks)
          .set({
            reviewOutcome: outcome,
            reviewedBy: actor.id ?? null,
            reviewedAt: now,
            reviewNoteEnc: store.seal(note),
            updatedAt: now,
          })
          .where(eq(backgroundChecks.id, checkId))
          .returning();
        const aggregate = { type: 'background_check', id: checkId };
        // The note may restate the finding, so the audit row keeps the outcome only (I6).
        await store.audit(tx, actor, 'network.background_check.reviewed', aggregate, { outcome });
        return store.toCheck(row!);
      });
    },

    /**
     * Records results of pending checks and suspends lapsed vendors; counts only changes (the
     * network service's `poll`).
     */
    async pollChecks(): Promise<number> {
      const pending = await db
        .select()
        .from(backgroundChecks)
        .where(eq(backgroundChecks.status, 'pending'))
        .orderBy(asc(backgroundChecks.updatedAt))
        .limit(POLL_BATCH);
      let changed = await failStale();
      let failure: unknown;
      // To the back of the queue, so one slow or failing check cannot starve the rest.
      const rotate = (id: string) =>
        db
          .update(backgroundChecks)
          .set({ updatedAt: clock.now() })
          .where(and(eq(backgroundChecks.id, id), inArray(backgroundChecks.status, ['pending'])));
      for (const check of pending) {
        try {
          // The instance that started it; while it cannot be reached, an outage (asked again).
          const provider = providers.of(check.providerInstance);
          if (!provider) throw new VerificationUnavailableError();
          const result = await provider.backgroundCheckResult(check.providerRef ?? '');
          if (result.status === 'pending') {
            await rotate(check.id);
          } else {
            changed += await recordResult(check, {
              status: result.status,
              findings: result.findings,
            });
          }
        } catch (error) {
          await rotate(check.id);
          if (!(error instanceof VerificationUnavailableError)) failure ??= error;
        }
      }
      changed += await suspendExpired();
      if (failure) throw failure;
      return changed;
    },
  };
}
