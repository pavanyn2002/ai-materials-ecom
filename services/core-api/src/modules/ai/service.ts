// The AI module (docs/design/ai-gateway.md): the gateway every feature drafts through, Ops'
// settings per purpose, and the sweep that keeps counters and the call log short.
import {
  createAiGateway,
  type AiErrorStage,
  type AiGateway,
  type AiPrompt,
  type AiProvider,
} from '@platform/ai';
import { writeAudit } from '@platform/db-kit';
import { AppError, istDate, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, count, eq, gte, lt, sql } from 'drizzle-orm';
import { aiCalls, aiPurposeSettings, aiQuotaUsage, AI_OUTCOMES } from './schema';
import { AI_CALLS_RETENTION, callsKeptAfter, tuningOf } from './settings';
import { postgresAiStore } from './store';
import type { AiDrafts } from './wire';
import type { SettingsReader, SettingsTxReader } from '../settings';

const DAY_MS = 86_400_000;
/** Counters are needed for today only; a month is kept to answer questions about them. */
const QUOTA_KEEP_DAYS = 35;
/** The usage Ops see beside each purpose (its DTO's lastSevenDays). */
const USAGE_DAYS = 7;

export interface AiActor {
  userId: string;
  requestId?: string;
}

/** Ops' counts: a `max_tokens` call is counted as invalid output (the DTO keeps its six). */
export type OutcomeCounts = Record<(typeof AI_OUTCOMES)[number], number>;

export interface AiPurposeView {
  purpose: string;
  description: string;
  promptVersion: string;
  effort: string;
  /** False where this environment has no AI provider: every purpose answers `disabled`. */
  available: boolean;
  enabled: boolean;
  dailyQuota: number;
  defaultDailyQuota: number;
  /** Null while the prompt's defaults apply. */
  version: number | null;
  today: OutcomeCounts;
  lastSevenDays: OutcomeCounts;
}

/** Never asked: with no provider every purpose is switched off. */
const OFF: AiProvider = {
  name: 'off',
  complete: () => Promise.reject(new Error('AI is off')),
};

const isUniqueViolation = (error: unknown): boolean =>
  (error as { cause?: { code?: string } }).cause?.code === '23505' ||
  (error as { code?: string }).code === '23505';

const zero = (): OutcomeCounts =>
  Object.fromEntries(AI_OUTCOMES.map((o) => [o, 0])) as OutcomeCounts;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPrompt = AiPrompt<any, any>;

export function createAi(deps: {
  db: Db;
  clock: Clock;
  /** Null when AI is off here: every purpose then answers `disabled` without a call. */
  provider: AiProvider | null;
  prompts: readonly AnyPrompt[];
  onError?: (error: unknown, purpose: string, stage: AiErrorStage) => void;
  /**
   * The register (configuration.md S3): the model, each purpose's effort and output ceiling, and
   * the call log's retention (read from the register itself by the sweep, with 
efsIn).
   */
  settings?: (SettingsReader & Partial<SettingsTxReader>) | undefined;
}) {
  const { db, clock, settings } = deps;
  const store = postgresAiStore(db);
  const available = deps.provider !== null;
  const gateway: AiGateway = createAiGateway({
    provider: deps.provider ?? OFF,
    store: available
      ? store
      : { ...store, settings: async () => ({ enabled: false, dailyQuota: 0 }) },
    clock,
    prompts: deps.prompts,
    ...(deps.onError ? { onError: deps.onError } : {}),
    ...(settings
      ? { tuning: (purpose: string) => tuningOf(settings, gateway.prompts.get(purpose)!) }
      : {}),
  });

  function promptOf(purpose: string): AnyPrompt {
    const prompt = gateway.prompts.get(purpose);
    if (!prompt) throw new AppError('NOT_FOUND', 404, `No AI purpose ${purpose}.`);
    return prompt;
  }

  async function purposes(): Promise<AiPurposeView[]> {
    const now = clock.now();
    const todayStart = new Date(`${istDate(now)}T00:00:00+05:30`);
    const [settings, usage] = await Promise.all([
      db.select().from(aiPurposeSettings),
      db
        .select({
          purpose: aiCalls.purpose,
          outcome: aiCalls.outcome,
          week: count(),
          today: sql<number>`count(*) filter (where ${aiCalls.createdAt} >= ${todayStart})`.mapWith(
            Number,
          ),
        })
        .from(aiCalls)
        .where(gte(aiCalls.createdAt, new Date(now.getTime() - USAGE_DAYS * DAY_MS)))
        .groupBy(aiCalls.purpose, aiCalls.outcome),
    ]);
    return [...gateway.prompts.values()]
      .sort((a, b) => a.purpose.localeCompare(b.purpose))
      .map((prompt) => {
        const set = settings.find((s) => s.purpose === prompt.purpose);
        const today = zero();
        const lastSevenDays = zero();
        for (const row of usage.filter((u) => u.purpose === prompt.purpose)) {
          const counted = row.outcome === 'max_tokens' ? 'invalid_output' : row.outcome;
          today[counted] += row.today;
          lastSevenDays[counted] += row.week;
        }
        return {
          purpose: prompt.purpose,
          description: prompt.description,
          promptVersion: prompt.version,
          // The effort in force (a setting), the prompt's own until one is set.
          effort: deps.settings
            ? (tuningOf(deps.settings, prompt).effort ?? prompt.effort)
            : prompt.effort,
          available,
          enabled: set?.enabled ?? true,
          dailyQuota: set?.dailyQuota ?? prompt.defaultDailyQuota,
          defaultDailyQuota: prompt.defaultDailyQuota,
          version: set?.version ?? null,
          today,
          lastSevenDays,
        };
      });
  }

  /** Ops switch a purpose on or off, or change its quota; takes effect on the next call. */
  async function update(
    purpose: string,
    change: { enabled: boolean; dailyQuota: number; version?: number | undefined },
    actor: AiActor,
  ): Promise<AiPurposeView> {
    const prompt = promptOf(purpose);
    await saveSettings(prompt, change, actor).catch((error: unknown) => {
      // Two first saves at once: the row the other made is the change this one did not see.
      if (isUniqueViolation(error)) {
        throw new AppError('STALE', 409, 'These settings changed since you opened them.');
      }
      throw error;
    });
    const view = (await purposes()).find((p) => p.purpose === purpose);
    if (!view) throw new AppError('NOT_FOUND', 404, `No AI purpose ${purpose}.`);
    return view;
  }

  function saveSettings(
    prompt: AnyPrompt,
    change: { enabled: boolean; dailyQuota: number; version?: number | undefined },
    actor: AiActor,
  ) {
    const { purpose } = prompt;
    return db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(aiPurposeSettings)
        .where(eq(aiPurposeSettings.purpose, purpose))
        .for('update');
      if (change.version !== undefined && change.version !== (current?.version ?? 0)) {
        throw new AppError('STALE', 409, 'These settings changed since you opened them.');
      }
      const before = current
        ? { enabled: current.enabled, dailyQuota: current.dailyQuota }
        : { enabled: true, dailyQuota: prompt.defaultDailyQuota };
      const row = {
        enabled: change.enabled,
        dailyQuota: change.dailyQuota,
        updatedBy: actor.userId,
        updatedAt: clock.now(),
        version: (current?.version ?? 0) + 1,
      };
      if (current) {
        await tx.update(aiPurposeSettings).set(row).where(eq(aiPurposeSettings.purpose, purpose));
      } else {
        await tx.insert(aiPurposeSettings).values({ purpose, ...row });
      }
      await writeAudit(
        tx,
        {
          actor: { type: 'user', id: actor.userId },
          action: 'ai.purpose.updated',
          aggregate: { type: 'ai_purpose', id: purpose },
          before,
          after: { enabled: change.enabled, dailyQuota: change.dailyQuota },
          ...(actor.requestId ? { requestId: actor.requestId } : {}),
        },
        clock,
      );
    });
  }

  /**
   * The call log's retention for a purge: read from the register itself (not this instance's copy),
   * so a failed read deletes nothing (fail closed); a value outside the registry's bounds is not
   * used. Without the register (a module built alone), the shipped default.
   */
  async function callsRetention(): Promise<number | null> {
    if (!settings?.refsIn) return AI_CALLS_RETENTION.default;
    const [ref] = await settings.refsIn(db, [AI_CALLS_RETENTION]);
    const days = ref?.value;
    const { min, max } = AI_CALLS_RETENTION.type;
    return typeof days === 'number' && Number.isInteger(days) && days >= min && days <= max
      ? days
      : null;
  }

  /** Deletes counters past a month and calls past their retention; returns how many rows went. */
  async function sweep(): Promise<number> {
    const now = clock.now();
    // The retention first: a register that cannot answer stops the sweep before any delete.
    const days = await callsRetention();
    const counters = await db
      .delete(aiQuotaUsage)
      .where(lt(aiQuotaUsage.day, istDate(new Date(now.getTime() - QUOTA_KEEP_DAYS * DAY_MS))));
    if (days === null) return counters.rowCount ?? 0;
    const calls = await db.delete(aiCalls).where(lt(aiCalls.createdAt, callsKeptAfter(now, days)));
    return (counters.rowCount ?? 0) + (calls.rowCount ?? 0);
  }

  /**
   * A2: the call under this id if this actor drafted with this purpose, about this subject, in the
   * last day (its model and prompt version); otherwise undefined.
   */
  async function draftedCall(
    callId: string,
    purpose: string,
    actorRef: string,
    subjectRef: string,
  ): Promise<{ model: string; promptVersion: string } | undefined> {
    const [row] = await db
      .select({ model: aiCalls.model, promptVersion: aiCalls.promptVersion })
      .from(aiCalls)
      .where(
        and(
          eq(aiCalls.id, callId),
          eq(aiCalls.purpose, purpose),
          eq(aiCalls.actorRef, actorRef),
          eq(aiCalls.subjectRef, subjectRef),
          eq(aiCalls.outcome, 'ok'),
          gte(aiCalls.createdAt, new Date(clock.now().getTime() - DAY_MS)),
        ),
      );
    return row;
  }

  /** The port feature modules draft through. */
  const drafts: AiDrafts = {
    draft: gateway.draft,
    settings: gateway.settings,
    drafted: async (...args) => (await draftedCall(...args)) !== undefined,
    draftedCall,
  };

  return { gateway, drafts, purposes, update, sweep };
}

export type Ai = ReturnType<typeof createAi>;
