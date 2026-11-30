// The job that runs data requests (docs/design/data-rights.md §3, §7): it leases one due request
// at a time, checks a due erasure for open business, asks each part for its data or its erasure
// (in order for an erasure, Identity last), retries what fails, has the bundle made, and expires
// old downloads. Every step leaves an audit row with ids, counts and codes only (I7).
import { emitMetric } from '@platform/kernel/logger';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNull, lte, or } from 'drizzle-orm';
import type { PersonalDataPart } from './ports';
import { auditStep, partsOf, type DataRequest, type DataRequestPart } from './record';
import {
  BLOCKED_RECHECK_MS,
  BUNDLE_POLL_MS,
  BUNDLE_TIMEOUT_MS,
  errorCode,
  fileOf,
  LEASE_MS,
  MAX_ATTEMPTS,
  retryDelayMs,
} from './rules';
import { privacyRequestParts, privacyRequests, type RequestBlocker } from './schema';
import type { DataRightsDeps } from './service';
import { EXPORT_KEPT } from './settings';

const DAY_MS = 86_400_000;
/** Requests one run of the job advances at most. */
const BATCH = 10;
const SYSTEM = { type: 'system' } as const;
/** A blockers check that could not reach a part is tried again after this (§7). */
const BLOCKERS_RETRY_MS = 15 * 60_000;

/**
 * The request moved under the job (a cancel, an Ops close, another instance after the lease ran
 * out): the job's write matched nothing, so it stops without touching the request again.
 */
class LeaseLost extends Error {
  constructor() {
    super('the request changed while the job worked on it');
  }
}

export function createDataRightsRunner(deps: DataRightsDeps) {
  const { db, clock } = deps;
  const partByName = new Map<string, PersonalDataPart>(deps.parts.map((p) => [p.name, p]));
  const log = deps.logger || undefined;
  const at = (offsetMs: number) => new Date(clock.now().getTime() + offsetMs);

  /** Leases the next due request (several instances may run the job). */
  async function claim(): Promise<DataRequest | undefined> {
    const now = clock.now();
    const due = db
      .select({ id: privacyRequests.id })
      .from(privacyRequests)
      .where(
        and(
          lte(privacyRequests.nextRunAt, now),
          or(isNull(privacyRequests.leasedUntil), lte(privacyRequests.leasedUntil, now)),
        ),
      )
      .orderBy(asc(privacyRequests.nextRunAt))
      .limit(1)
      .for('update', { skipLocked: true });
    const [row] = await db
      .update(privacyRequests)
      .set({ leasedUntil: at(LEASE_MS) })
      .where(inArray(privacyRequests.id, due))
      .returning();
    return row;
  }

  /**
   * The job's writes are fenced: only while the request is still in the status it was claimed in
   * and still under this run's lease, so a person's cancel or an Ops close is never overwritten.
   */
  const fence = (row: DataRequest) =>
    and(
      eq(privacyRequests.id, row.id),
      eq(privacyRequests.status, row.status),
      row.leasedUntil
        ? eq(privacyRequests.leasedUntil, row.leasedUntil)
        : isNull(privacyRequests.leasedUntil),
    );

  async function update(row: DataRequest, values: Partial<DataRequest>, tx: Db | Tx = db) {
    const moved = await tx
      .update(privacyRequests)
      .set({ ...values, leasedUntil: null })
      .where(fence(row))
      .returning({ id: privacyRequests.id });
    if (moved.length === 0) throw new LeaseLost();
  }

  /** A failed part (§7): retried with backoff, or the request needs a person after MAX_ATTEMPTS. */
  async function failed(row: DataRequest, part: DataRequestPart, error: unknown) {
    const code = errorCode(error);
    const attempts = part.attempts + 1;
    const exhausted = attempts >= MAX_ATTEMPTS;
    if (log)
      log.warn({ request: row.id, part: part.part, attempts, code }, 'data request part failed');
    await db.transaction(async (tx) => {
      await tx
        .update(privacyRequestParts)
        .set({
          attempts,
          lastError: code,
          nextAttemptAt: exhausted ? null : at(retryDelayMs(attempts)),
        })
        .where(
          and(eq(privacyRequestParts.requestId, row.id), eq(privacyRequestParts.part, part.part)),
        );
      if (exhausted) {
        const values = { status: 'needs_person', attention: 'part_failed' } as const;
        await update(row, { ...values, nextRunAt: null, updatedAt: clock.now() }, tx);
      }
      await auditStep(tx, clock, {
        id: row.id,
        action: exhausted ? 'privacy.request.needs_person' : 'privacy.part.failed',
        actor: SYSTEM,
        after: { part: part.part, attempts, code },
      });
    });
    return exhausted;
  }

  /** I5: every part's open business, or why the check could not be made. */
  async function blockersOf(userId: string) {
    const found: RequestBlocker[] = [];
    for (const part of deps.parts) {
      try {
        for (const b of await part.blockers(userId)) found.push({ ...b, part: part.name });
      } catch (error) {
        return { found, unreachable: { part: part.name, code: errorCode(error) } };
      }
    }
    return { found, unreachable: null };
  }

  /** A due erasure, or a blocked one checked again: blocked, or started part by part. */
  async function checkErasure(row: DataRequest) {
    const { found, unreachable } = await blockersOf(row.userId);
    if (unreachable) {
      if (log) log.warn({ request: row.id, ...unreachable }, 'erasure blockers check failed');
      return update(row, { nextRunAt: at(BLOCKERS_RETRY_MS) });
    }
    if (found.length > 0) return blocked(row, found);
    const now = clock.now();
    await db.transaction(async (tx) => {
      // Fenced first: a cancel or a close since the claim stops the erasure before any part.
      const values = { status: 'in_progress', attention: null, blockers: null } as const;
      await update(row, { ...values, nextRunAt: now, updatedAt: now }, tx);
      await tx
        .insert(privacyRequestParts)
        .values(
          deps.parts.map((part, position) => ({
            requestId: row.id,
            part: part.name,
            position,
            status: 'pending' as const,
            nextAttemptAt: now,
          })),
        )
        .onConflictDoNothing();
      await auditStep(tx, clock, { id: row.id, action: 'privacy.erasure.started', actor: SYSTEM });
    });
  }

  /** I5: open business found; the request waits for a person or the next daily check. */
  async function blocked(row: DataRequest, found: RequestBlocker[]) {
    const changed =
      row.status !== 'needs_person' || JSON.stringify(row.blockers) !== JSON.stringify(found);
    await db.transaction(async (tx) => {
      const values = { status: 'needs_person', attention: 'blocked', blockers: found } as const;
      const due = { nextRunAt: at(BLOCKED_RECHECK_MS), updatedAt: clock.now() };
      await update(row, { ...values, ...due }, tx);
      if (!changed) return;
      await auditStep(tx, clock, {
        id: row.id,
        action: 'privacy.erasure.blocked',
        actor: SYSTEM,
        after: { blockers: found.map((b) => ({ part: b.part, kind: b.kind, ref: b.ref })) },
      });
    });
  }

  /** False when open business (or an unreachable part) now stops the erasure before Identity. */
  async function stillClear(row: DataRequest): Promise<boolean> {
    const { found, unreachable } = await blockersOf(row.userId);
    if (unreachable) {
      if (log) log.warn({ request: row.id, ...unreachable }, 'erasure blockers check failed');
      await update(row, { nextRunAt: at(BLOCKERS_RETRY_MS) });
      return false;
    }
    if (found.length === 0) return true;
    await blocked(row, found);
    return false;
  }

  /** One export part: its JSON staged for the bundle. */
  async function exportPart(row: DataRequest, part: DataRequestPart): Promise<boolean> {
    try {
      const source = partByName.get(part.part);
      if (!source) throw Object.assign(new Error('unknown part'), { code: 'PART_UNKNOWN' });
      const records = await source.export(row.userId);
      const body = JSON.stringify(
        { part: part.part, person: row.userId, exportedAt: clock.now().toISOString(), records },
        null,
        2,
      );
      const key = await deps.bundles.stage(row.id, part.part, new TextEncoder().encode(body));
      await db.transaction(async (tx) => {
        await tx
          .update(privacyRequestParts)
          .set({
            status: 'done',
            stagedKey: key,
            lastError: null,
            nextAttemptAt: null,
            doneAt: clock.now(),
          })
          .where(
            and(eq(privacyRequestParts.requestId, row.id), eq(privacyRequestParts.part, part.part)),
          );
        await auditStep(tx, clock, {
          id: row.id,
          action: 'privacy.part.exported',
          actor: SYSTEM,
          after: {
            part: part.part,
            rows: Object.fromEntries(Object.entries(records).map(([k, v]) => [k, v.length])),
          },
        });
      });
      return true;
    } catch (error) {
      return !(await failed(row, part, error));
    }
  }

  /** The bundle asked for once every part is staged, then followed until it is stored. */
  async function bundle(row: DataRequest, parts: DataRequestPart[]) {
    const now = clock.now();
    if (!row.bundleMediaId) {
      const partKeys = Object.fromEntries(
        parts.flatMap((p) => (p.stagedKey ? [[fileOf(p.part), p.stagedKey]] : [])),
      );
      const expiresAt = at(deps.settings.at(EXPORT_KEPT) * DAY_MS);
      await db.transaction(async (tx) => {
        const mediaId = await deps.bundles.request(
          { ownerId: row.userId, partKeys, expiresAt },
          undefined,
          tx,
        );
        // Fenced: a second instance past the lease rolls its bundle back instead of asking twice.
        const values = { bundleMediaId: mediaId, expiresAt, nextRunAt: at(BUNDLE_POLL_MS) };
        await update(row, { ...values, updatedAt: now }, tx);
        await auditStep(tx, clock, {
          id: row.id,
          action: 'privacy.export.assembling',
          actor: SYSTEM,
        });
      });
      return;
    }
    const state = await deps.bundles.state(row.bundleMediaId);
    if (state === 'ready') {
      await update(row, {
        status: 'ready',
        readyAt: now,
        nextRunAt: row.expiresAt,
        updatedAt: now,
      });
      await auditStep(db, clock, { id: row.id, action: 'privacy.export.ready', actor: SYSTEM });
      if (log)
        emitMetric(log, { namespace: 'platform/core-api', name: 'DataExportsReady', value: 1 });
      return;
    }
    // updatedAt is when the bundle was asked for: polling leaves it alone.
    const late = now.getTime() - row.updatedAt.getTime() > BUNDLE_TIMEOUT_MS;
    if (state === 'failed' || late) {
      await update(row, {
        status: 'needs_person',
        attention: 'bundle_failed',
        nextRunAt: null,
        updatedAt: now,
      });
      await auditStep(db, clock, {
        id: row.id,
        action: 'privacy.request.needs_person',
        actor: SYSTEM,
        after: { code: state === 'failed' ? 'BUNDLE_FAILED' : 'BUNDLE_LATE' },
      });
      return;
    }
    await update(row, { nextRunAt: at(BUNDLE_POLL_MS) });
  }

  async function runExport(row: DataRequest) {
    if (row.bundleMediaId) return bundle(row, await partsOf(db, row.id));
    const now = clock.now().getTime();
    for (const part of await partsOf(db, row.id)) {
      const due = part.status === 'pending' && (part.nextAttemptAt?.getTime() ?? 0) <= now;
      if (due && !(await exportPart(row, part))) return; // the request now needs a person
    }
    const parts = await partsOf(db, row.id);
    const waiting = parts.filter((p) => p.status === 'pending');
    if (waiting.length === 0) return bundle(row, parts);
    const next = Math.min(...waiting.map((p) => p.nextAttemptAt?.getTime() ?? now));
    await update(row, { nextRunAt: new Date(next) });
  }

  /** The lease taken again, fenced: a run that overran it stops before erasing more (§7). */
  async function renew(row: DataRequest): Promise<DataRequest> {
    const [renewed] = await db
      .update(privacyRequests)
      .set({ leasedUntil: at(LEASE_MS) })
      .where(fence(row))
      .returning();
    if (!renewed) throw new LeaseLost();
    return renewed;
  }

  /** One part's erasure and its audit row; a failure is retried or sent to a person. */
  async function erasePart(row: DataRequest, part: DataRequestPart, now: Date): Promise<boolean> {
    try {
      const source = partByName.get(part.part);
      if (!source) throw Object.assign(new Error('unknown part'), { code: 'PART_UNKNOWN' });
      const result = await source.erase(row.userId, { requestId: row.id, at: now });
      const { deleted, detached, held } = result;
      const outcome = { part: part.part, deleted, detached, held };
      await db.transaction(async (tx) => {
        await tx
          .update(privacyRequestParts)
          .set({
            status: 'done',
            outcome,
            lastError: null,
            nextAttemptAt: null,
            doneAt: clock.now(),
          })
          .where(
            and(eq(privacyRequestParts.requestId, row.id), eq(privacyRequestParts.part, part.part)),
          );
        await auditStep(tx, clock, {
          id: row.id,
          action: 'privacy.part.erased',
          actor: SYSTEM,
          after: {
            ...outcome,
            held: held.map((h) => ({ dataClass: h.dataClass, count: h.count, until: h.until })),
          },
        });
      });
      return true;
    } catch (error) {
      if (!(await failed(row, part, error))) {
        await update(row, { nextRunAt: at(retryDelayMs(part.attempts + 1)) });
      }
      return false;
    }
  }

  /** I6: parts in order, each only after the one before it; Identity is the last. */
  async function runErasure(claimed: DataRequest) {
    let row = claimed;
    const parts = await partsOf(db, row.id);
    const now = clock.now();
    for (const [index, part] of parts.entries()) {
      if (part.status === 'done') continue;
      if (part.nextAttemptAt && part.nextAttemptAt > now) {
        return update(row, { nextRunAt: part.nextAttemptAt });
      }
      // I5 again before the last part (Identity): business opened since the erasure started.
      if (index === parts.length - 1 && !(await stillClear(row))) return;
      row = await renew(row);
      if (!(await erasePart(row, part, now))) return;
    }
    const done = await partsOf(db, row.id);
    const summary = done.flatMap((p) => (p.outcome ? [p.outcome] : []));
    await update(row, {
      status: 'done',
      summary,
      completedAt: now,
      nextRunAt: null,
      updatedAt: now,
    });
    await auditStep(db, clock, {
      id: row.id,
      action: 'privacy.erasure.done',
      actor: SYSTEM,
      after: {
        parts: summary.length,
        held: summary.flatMap((s) => s.held.map((h) => h.dataClass)),
      },
    });
    if (log) emitMetric(log, { namespace: 'platform/core-api', name: 'AccountsErased', value: 1 });
  }

  async function expire(row: DataRequest) {
    if (!row.expiresAt || row.expiresAt > clock.now())
      return update(row, { nextRunAt: row.expiresAt });
    await update(row, { status: 'expired', nextRunAt: null, updatedAt: clock.now() });
    await auditStep(db, clock, { id: row.id, action: 'privacy.export.expired', actor: SYSTEM });
  }

  async function advance(row: DataRequest) {
    if (row.status === 'cooling_off') return checkErasure(row);
    if (row.status === 'needs_person' && row.attention === 'blocked') return checkErasure(row);
    if (row.status === 'in_progress') {
      return row.kind === 'export' ? runExport(row) : runErasure(row);
    }
    if (row.status === 'ready') return expire(row);
    return update(row, { nextRunAt: null });
  }

  return {
    /** Advances up to BATCH due requests; returns how many it took. */
    async process(): Promise<number> {
      let taken = 0;
      for (; taken < BATCH; taken += 1) {
        const row = await claim();
        if (!row) break;
        try {
          await advance(row);
        } catch (error) {
          if (error instanceof LeaseLost) {
            if (log) log.info({ request: row.id }, 'data request changed under the job');
            continue;
          }
          // A bug or the database: look again in a minute, never in a tight loop.
          if (log)
            log.error({ request: row.id, code: errorCode(error) }, 'data request step failed');
          await update(row, { nextRunAt: at(60_000) }).catch((lost: unknown) => {
            // Moved on meanwhile (a cancel, a close): nothing to put off.
            if (!(lost instanceof LeaseLost)) throw lost;
          });
        }
      }
      return taken;
    },
  };
}

export type DataRightsRunner = ReturnType<typeof createDataRightsRunner>;
