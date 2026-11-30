// Previews' routes (docs/design/adaptability.md §10.2, A6; R3-37): a preview made of drafts and
// kept, and one read again. `customise:read` opens them (Ops, Finance, admins); naming a setting's
// draft, or reading a preview that names one, also needs `config:read`, and a pricing rule
// `pricing:read` (the service). Counts are over every city; samples that are records show only the
// reader's cities (cities.md C7).
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import {
  effectsFor,
  MAX_PREVIEW_DRAFTS,
  PREVIEW_MAX_AGE_MS,
  PREVIEW_RULE_KINDS,
  type PreviewEffect,
  type SampleAllowed,
} from './preview-rules';
import type { ConfigPreview } from './preview-schema';
import type { Previews, PreviewViewer } from './previews';

const READ = { auth: { permission: 'customise:read', kinds: ['staff'] } } as const;
/**
 * A preview reads many records, bounded, and runs each named draft's simulator (up to 20): twenty
 * a minute, the dry run's own limit (R3-11 PVW-2; the rest of PVW-2 is open in
 * security-and-load.md §16.6).
 */
export const PREVIEWS_PER_MINUTE = 20;
/** PVW-2 per person, not per address (staff share an office's network); raised only by tests. */
const previewLimit = (max = PREVIEWS_PER_MINUTE) => ({
  max,
  timeWindow: '1 minute',
  keyGenerator: (request: FastifyRequest) => {
    const principal = request.principal as { userId?: string } | null;
    return principal?.userId ? `previews:${principal.userId}` : request.ip;
  },
});
const tags = ['customise'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_${ULID}$`));
/** As `POST /admin/pricing/rules` takes a scope. */
const RuleScope = z.string().regex(/^(default|(category|service|party):[A-Za-z0-9_.-]{1,64})$/);

const DraftDto = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('setting'),
    id: z.string(),
    key: z.string(),
    scope: z.string(),
    validFrom: z.iso.datetime().nullable(),
  }),
  z.object({
    type: z.literal('item'),
    id: z.string(),
    kind: z.string(),
    key: z.string(),
    revision: z.number().int(),
  }),
  z.object({
    type: z.literal('pricing_rule'),
    kind: z.enum(PREVIEW_RULE_KINDS),
    scope: z.string(),
    rateBps: z.number().int().nullable(),
    amountPaise: z.string().nullable(),
    /** Null: from when it is added. */
    effectiveFrom: z.iso.datetime().nullable(),
  }),
]);

const EffectDto = z.object({
  /** `checkouts`, `quotes`, `releases`, `funding`, `contracts`, `policy_versions`, … */
  effect: z.string(),
  /** The draft it is about (its key); null for the drafts together. */
  draft: z.string().nullable(),
  label: z.string(),
  /** Its samples are records in cities: a reader scoped to cities sees theirs only. */
  placed: z.boolean(),
  counts: z.record(z.string(), z.number()),
  samples: z.array(z.record(z.string(), z.unknown())),
  truncated: z.boolean(),
  notes: z.array(z.string()),
  /** It could not be worked out: why (a code); the other effects stand. */
  failed: z.string().nullable(),
});

const PreviewDto = z.object({
  id: z.string(),
  drafts: z.array(DraftDto),
  effects: z.array(EffectDto),
  requestedBy: z.string(),
  requestedAt: z.iso.datetime(),
  /** Until when it lets the drafts it names be activated (A6: 24 hours). */
  freshUntil: z.iso.datetime(),
  fresh: z.boolean(),
});

const effectOut = (e: PreviewEffect): z.infer<typeof EffectDto> => ({
  effect: e.effect,
  draft: e.draft,
  label: e.label,
  placed: e.placed,
  counts: e.counts,
  samples: e.samples,
  truncated: e.truncated,
  notes: e.notes,
  failed: e.failed ?? null,
});

const previewOut = (
  row: ConfigPreview,
  now: Date,
  allowed: SampleAllowed | undefined,
): z.infer<typeof PreviewDto> => {
  const freshUntil = new Date(row.requestedAt.getTime() + PREVIEW_MAX_AGE_MS);
  return {
    id: row.id,
    drafts: row.drafts,
    effects: effectsFor(row.effects, allowed).map(effectOut),
    requestedBy: row.requestedBy,
    requestedAt: row.requestedAt.toISOString(),
    freshUntil: freshUntil.toISOString(),
    fresh: now.getTime() <= freshUntil.getTime(),
  };
};

const viewerOf = (request: FastifyRequest): PreviewViewer => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'staff') throw new AppError('FORBIDDEN', 403, 'Staff only.');
  return {
    id: principal.userId,
    permissions: principal.permissions,
    cities: principal.cities ?? null,
    requestId: request.id,
  };
};

export function registerPreviewRoutes(
  app: ZodApp,
  previews: Previews,
  deps: {
    now: () => Date;
    /** The reader's place test (cities.md C7; `placeAllowedOf`), wired by the app. */
    allowedOf: (request: FastifyRequest) => SampleAllowed | undefined;
    /** Previews a person may make a minute (PVW-2); `PREVIEWS_PER_MINUTE` unset. */
    perMinute?: number | undefined;
  },
): void {
  const MAKE = { ...READ, rateLimit: previewLimit(deps.perMinute) };
  app.post(
    '/admin/customise/previews',
    {
      config: MAKE,
      schema: {
        operationId: 'createConfigPreview',
        tags,
        body: z.object({
          settings: z.array(Id('cfv')).max(MAX_PREVIEW_DRAFTS).default([]),
          items: z.array(Id('cfi')).max(MAX_PREVIEW_DRAFTS).default([]),
          /** Commission and platform-fee rules as `POST /admin/pricing/rules` would add them. */
          pricingRules: z
            .array(
              z.object({
                kind: z.enum(PREVIEW_RULE_KINDS),
                scope: RuleScope,
                rateBps: z.number().int().min(0).max(10_000).optional(),
                amountPaise: z
                  .string()
                  .regex(/^\d{1,15}$/)
                  .optional(),
                /** Omitted: from when it is added (`POST /admin/pricing/rules` without one). */
                effectiveFrom: z.iso.datetime().optional(),
              }),
            )
            .max(MAX_PREVIEW_DRAFTS)
            .default([]),
        }),
        response: { 201: PreviewDto },
      },
    },
    async (request, reply) => {
      const { settings, items, pricingRules } = request.body;
      const row = await previews.create(
        {
          settings,
          items,
          pricingRules: pricingRules.map((r) => ({
            kind: r.kind,
            scope: r.scope,
            rateBps: r.rateBps ?? null,
            // As the pricing route reads it (`BigInt`), so "0500" names the rule "500" adds.
            amountPaise: r.amountPaise === undefined ? null : BigInt(r.amountPaise).toString(),
            effectiveFrom: r.effectiveFrom ?? null,
          })),
        },
        viewerOf(request),
      );
      return reply.code(201).send(previewOut(row, deps.now(), deps.allowedOf(request)));
    },
  );

  app.get(
    '/admin/customise/previews/:id',
    {
      config: READ,
      schema: {
        operationId: 'getConfigPreview',
        tags,
        params: z.object({ id: Id('cpv') }),
        response: { 200: PreviewDto },
      },
    },
    async (request) =>
      previewOut(
        await previews.get(request.params.id, viewerOf(request)),
        deps.now(),
        deps.allowedOf(request),
      ),
  );
}
