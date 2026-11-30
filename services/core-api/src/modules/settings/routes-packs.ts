// Rule packs' routes (docs/design/configuration.md §4, §10 S5): upload a pack, read its diff and
// golden cases, decide each row, review, reopen, reject, and activate as a second person. The
// service checks Finance's permission for each step (C5); every route here also names one (O1).
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { SettingsActor } from './activation-rules';
import { MAX_PACK_BYTES } from './pack-envelope';
import {
  acceptBlocked,
  PACK_STATUSES,
  ROW_CHANGES,
  ROW_DECISIONS,
  type ActivationPlan,
  type CaseResult,
} from './pack-rules';
import type { ConfigPack } from './pack-schema';
import type { RulePacks } from './packs';

const tags = ['settings'];
const READ = { auth: { permission: 'config:read', kinds: ['staff'] } } as const;
const TAX = { auth: { permission: 'config:tax:manage', kinds: ['staff'] } } as const;
/**
 * RL-1: an import parses up to MAX_PACK_BYTES and runs its golden cases over the register; Finance
 * imports a few packs a year. Per person, far beyond that.
 */
const IMPORT = {
  ...TAX,
  rateLimit: {
    max: 30,
    timeWindow: '1 minute',
    keyGenerator: (request: FastifyRequest) =>
      request.principal && 'userId' in request.principal ? request.principal.userId : request.ip,
  },
} as const;

const iso = (d: Date | null) => d?.toISOString() ?? null;

const RegisterRefDto = z.object({ rowId: z.string(), value: z.unknown(), validFrom: z.string() });
const CountsDto = z.object({
  new: z.number().int(),
  changed: z.number().int(),
  unchanged: z.number().int(),
  present: z.number().int(),
  conflict: z.number().int(),
  accepted: z.number().int(),
  excluded: z.number().int(),
  undecided: z.number().int(),
});

const PackSummaryDto = z.object({
  id: z.string(),
  pack: z.string(),
  version: z.number().int(),
  country: z.string(),
  title: z.string().nullable(),
  note: z.string().nullable(),
  sha256: z.string(),
  status: z.enum(PACK_STATUSES),
  counts: CountsDto,
  importedBy: z.string(),
  importedAt: z.iso.datetime(),
  reviewedBy: z.string().nullable(),
  reviewedAt: z.iso.datetime().nullable(),
  activatedBy: z.string().nullable(),
  activatedAt: z.iso.datetime().nullable(),
  closedBy: z.string().nullable(),
  closedAt: z.iso.datetime().nullable(),
});

const PackRowDto = z.object({
  id: z.string(),
  key: z.string(),
  scope: z.string(),
  value: z.unknown(),
  validFrom: z.string(),
  citation: z.string(),
  note: z.string().nullable(),
  supersedes: z.string().nullable(),
  change: z.enum(ROW_CHANGES),
  /** The value in force for this scope at the row's start, before the pack. */
  current: RegisterRefDto.nullable(),
  /** Rows of this key and scope starting at or after it. */
  conflicts: z.array(RegisterRefDto),
  decision: z.enum(ROW_DECISIONS).nullable(),
  decidedBy: z.string().nullable(),
  decidedAt: z.string().nullable(),
  /**
   * A v2 row's family (adaptability.md §4.5: `gst_states`, `levy`, `levy_rate`, `gst_rate`,
   * `withholding_head`, `einvoice`), the file's row key and how sure its author is; null for v1.
   * A `table:` key is a rate written into Pricing's tables, its scope naming the code.
   */
  family: z.string().nullable(),
  rowKey: z.string().nullable(),
  confidence: z.enum(['verified', 'likely']).nullable(),
  /** Why accepting it is refused, if it is. */
  blocked: z.string().nullable(),
  outcome: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('added'), validFrom: z.string(), clamped: z.boolean() }),
      z.object({ kind: z.literal('skipped'), reason: z.string() }),
    ])
    .nullable(),
  /**
   * What activating now would do with an accepted row: start on its date; start at activation,
   * its date having passed (`late`: documents dated in between keep the value in force); be
   * skipped; or stop the activation (`stale`). Null for other rows and decided packs.
   */
  planned: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('on_date'), validFrom: z.string() }),
      z.object({ kind: z.literal('late'), validFrom: z.string() }),
      z.object({ kind: z.literal('skipped'), reason: z.string() }),
      z.object({ kind: z.literal('stale') }),
    ])
    .nullable(),
});

const CaseResultDto = z.object({
  name: z.string(),
  check: z.string(),
  pass: z.boolean(),
  actual: z.record(z.string(), z.unknown()).nullable(),
  problems: z.array(z.string()),
  /** The settings the case read. */
  reads: z.array(z.string()),
});

const SourceDto = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string().nullable(),
  kind: z.enum(['PRIMARY', 'SECONDARY']),
});

/** A v2 pack's envelope (§4.5): its year, law, sources and sign-off. */
const EnvelopeDto = z.object({
  format: z.literal('suite:statutory-pack/1'),
  fiscalYear: z.object({ from: z.string(), to: z.string() }),
  lawBasis: z.array(z.string()),
  basedOn: z.string().nullable(),
  sources: z.array(SourceDto),
  signOff: z.object({
    status: z.enum(['PENDING_SPECIALIST', 'SIGNED_OFF']),
    reviewer: z.string().nullable(),
    date: z.string().nullable(),
    reference: z.string().nullable(),
  }),
  preparedBy: z.string(),
  references: z.number().int(),
});

const PackDto = PackSummaryDto.extend({
  /** Null for a v1 file. */
  envelope: EnvelopeDto.nullable(),
  rows: z.array(PackRowDto),
  /** Run on the rows activating now would add (an active pack's on the register alone). */
  cases: z.array(CaseResultDto),
  /** Keys activating now would add that no case reads: activation refuses them. */
  unchecked: z.array(z.string()),
});

type Counted = ConfigPack & { counts: z.infer<typeof CountsDto> };
type Planned = z.infer<typeof PackRowDto>['planned'];

/** Each accepted row's fate in the plan, by row id. */
function plannedOf(plan: ActivationPlan | null): Map<string, Planned> {
  const planned = new Map<string, Planned>();
  if (!plan) return planned;
  for (const { row, validFrom, clamped } of plan.add) {
    planned.set(row.id, { kind: clamped ? 'late' : 'on_date', validFrom: validFrom.toISOString() });
  }
  for (const { row, reason } of plan.skip) planned.set(row.id, { kind: 'skipped', reason });
  for (const row of plan.stale) planned.set(row.id, { kind: 'stale' });
  return planned;
}

const summaryOut = (p: Counted): z.infer<typeof PackSummaryDto> => ({
  id: p.id,
  pack: p.pack,
  version: p.version,
  country: p.country,
  title: p.title,
  note: p.note,
  sha256: p.sha256,
  status: p.status,
  counts: p.counts,
  importedBy: p.importedBy,
  importedAt: p.importedAt.toISOString(),
  reviewedBy: p.reviewedBy,
  reviewedAt: iso(p.reviewedAt),
  activatedBy: p.activatedBy,
  activatedAt: iso(p.activatedAt),
  closedBy: p.closedBy,
  closedAt: iso(p.closedAt),
});

const packOut = (
  p: Counted & { caseResults: CaseResult[]; plan: ActivationPlan | null; unchecked: string[] },
): z.infer<typeof PackDto> => {
  const planned = plannedOf(p.plan);
  return {
    ...summaryOut(p),
    envelope: p.manifest.envelope ?? null,
    rows: p.manifest.rows.map((r) => ({
      id: r.id,
      key: r.key,
      scope: r.scope,
      value: r.value,
      validFrom: r.validFrom,
      citation: r.citation,
      note: r.note,
      supersedes: r.supersedes,
      change: r.change,
      current: r.current,
      conflicts: r.conflicts,
      decision: r.decision,
      decidedBy: r.decidedBy,
      decidedAt: r.decidedAt,
      family: r.family ?? null,
      rowKey: r.rowKey ?? null,
      confidence: r.confidence ?? null,
      blocked: acceptBlocked(r),
      outcome: r.outcome ?? null,
      planned: planned.get(r.id) ?? null,
    })),
    cases: p.caseResults,
    unchecked: p.unchecked,
  };
};

const actorOf = (request: FastifyRequest): SettingsActor => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'staff') throw new AppError('FORBIDDEN', 403, 'Staff only.');
  return { id: principal.userId, permissions: principal.permissions, requestId: request.id };
};

const PackParams = z.object({ id: z.string().regex(/^cfp_[0-9A-HJKMNP-TV-Z]{26}$/) });
const RowParams = PackParams.extend({ rowId: z.string().regex(/^cfv_[0-9A-HJKMNP-TV-Z]{26}$/) });

export function registerSettingsPackRoutes(app: ZodApp, packs: RulePacks): void {
  app.get(
    '/admin/settings/packs',
    {
      config: READ,
      schema: {
        operationId: 'listSettingPacks',
        tags,
        response: { 200: z.object({ packs: z.array(PackSummaryDto) }) },
      },
    },
    async () => ({ packs: (await packs.list()).map(summaryOut) }),
  );

  app.post(
    '/admin/settings/packs',
    {
      config: IMPORT,
      bodyLimit: MAX_PACK_BYTES * 2,
      schema: {
        operationId: 'importSettingPack',
        tags,
        /** The pack file's text, as uploaded: its SHA-256 is recorded (Q13). */
        body: z.object({ content: z.string().min(2).max(MAX_PACK_BYTES) }),
        response: { 201: PackDto },
      },
    },
    async (request, reply) =>
      reply.code(201).send(packOut(await packs.importPack(request.body.content, actorOf(request)))),
  );

  app.get(
    '/admin/settings/packs/:id',
    {
      config: READ,
      schema: {
        operationId: 'getSettingPack',
        tags,
        params: PackParams,
        response: { 200: PackDto },
      },
    },
    async (request) => packOut(await packs.get(request.params.id)),
  );

  app.post(
    '/admin/settings/packs/:id/rows/:rowId/decision',
    {
      config: TAX,
      schema: {
        operationId: 'decideSettingPackRow',
        tags,
        params: RowParams,
        body: z.object({ decision: z.enum(ROW_DECISIONS) }),
        response: { 200: PackDto },
      },
    },
    async (request) =>
      packOut(
        await packs.decide(
          request.params.id,
          request.params.rowId,
          request.body.decision,
          actorOf(request),
        ),
      ),
  );

  const step = (action: 'review' | 'reopen' | 'reject', operationId: string) =>
    app.post(
      `/admin/settings/packs/:id/${action}`,
      {
        config: TAX,
        schema: { operationId, tags, params: PackParams, response: { 200: PackDto } },
      },
      async (request) => packOut(await packs[action](request.params.id, actorOf(request))),
    );
  step('review', 'reviewSettingPack');
  step('reopen', 'reopenSettingPack');
  step('reject', 'rejectSettingPack');

  // The service also requires config:tax:manage and someone who neither imported, decided nor
  // reviewed the pack.
  app.post(
    '/admin/settings/packs/:id/activate',
    {
      config: { auth: { permission: 'config:activate', kinds: ['staff'] } },
      schema: {
        operationId: 'activateSettingPack',
        tags,
        params: PackParams,
        body: z.object({
          /** Rows whose date has passed start at activation: the activator confirms it. */
          acceptLateStart: z.boolean(),
        }),
        response: { 200: PackDto },
      },
    },
    async (request) =>
      packOut(
        await packs.activate(request.params.id, actorOf(request), {
          acceptLateStart: request.body.acceptLateStart,
        }),
      ),
  );
}
