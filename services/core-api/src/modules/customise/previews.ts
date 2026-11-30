// Previews (docs/design/adaptability.md §10.2, A6; R3-37): drafts named together (setting values,
// definition revisions, proposed commission and platform-fee rules), each effect worked out by the
// simulator the app wires for it over the module that owns the change (open documents re-priced,
// the policy versions bumped, the golden cases, the 30-day replay, the 7-day dry run, a template's
// sample render, a pack's coverage), and the answer kept as it was (`config_previews`) for the
// second person to see and A6 to find. Read only: nothing a preview works out is written anywhere
// else, and no draft is decided here.
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db } from '@platform/outbox';
import { eq, inArray } from 'drizzle-orm';
import type { ConfigValue } from '../settings';
import type { ItemKind } from './kinds';
import {
  draftKeyOf,
  failedEffect,
  itemDraftKey,
  MAX_PREVIEW_DRAFTS,
  settingDraftKey,
  type PreviewDraft,
  type PreviewEffect,
  type ProposedRule,
} from './preview-rules';
import { configPreviews, type ConfigPreview } from './preview-schema';
import { configItems, type ConfigItem } from './schema';

/** Who asks for a preview: their permissions decide which drafts they may name (C7 at read). */
export interface PreviewViewer {
  id: string;
  permissions: readonly string[];
  /** cities.md C7: null works in every city. */
  cities: readonly string[] | null;
  requestId?: string | undefined;
}

export interface PreviewInput {
  /** Setting values' drafts (`cfv_…`). */
  settings: readonly string[];
  /** Definition revisions' drafts (`cfi_…`). */
  items: readonly string[];
  /** Commission and platform-fee rules as they would be added. */
  pricingRules: readonly ProposedRule[];
}

/** Each effect's worker, wired by the app over the modules that own the change. */
export interface PreviewSimulators {
  /** Setting drafts and proposed rules together: open documents re-priced with them laid over. */
  money?(
    input: { settings: readonly ConfigValue[]; rules: readonly ProposedRule[] },
    viewer: PreviewViewer,
  ): Promise<PreviewEffect[]>;
  /** Setting drafts: the policy versions they bump (C7) and the golden cases (S5). */
  settings?(rows: readonly ConfigValue[]): Promise<PreviewEffect[]>;
  /** A definition revision's own effects, by kind; a kind without one has none to show. */
  items?: Readonly<
    Record<string, (item: ConfigItem, viewer: PreviewViewer) => Promise<PreviewEffect[]>>
  >;
}

const has = (viewer: PreviewViewer, permission: string) => viewer.permissions.includes(permission);
const forbidden = (message: string) => new AppError('FORBIDDEN', 403, message);
const notFound = () => new AppError('NOT_FOUND', 404, 'No such draft.');
const notDraft = (id: string) =>
  new AppError('PREVIEW_NOT_DRAFT', 409, 'Only a draft is previewed; this one was decided.', {
    id,
  });
const invalid = (problems: string[]) =>
  new AppError('PREVIEW_INVALID', 422, 'That preview cannot be made.', { problems });

/** A rule as `POST /admin/pricing/rules` would take it: commission a rate, a fee one or the other. */
export function ruleProblems(rule: ProposedRule): string[] {
  const rate = rule.rateBps !== null;
  const amount = rule.amountPaise !== null;
  if (rule.kind === 'commission' && (!rate || amount)) return ['a commission is a rate (rateBps)'];
  if (rate && amount) return ['a platform fee is a rate or an amount, not both'];
  if (!rate && !amount) return ['a rule needs a rate (rateBps) or an amount (amountPaise)'];
  return [];
}

export function createPreviews(deps: {
  db: Db;
  clock: Clock;
  /** The kinds this release declares (a draft of another kind cannot be previewed). */
  kinds: () => readonly ItemKind[];
  settings: { valuesById(exec: Db, ids: readonly string[]): Promise<ConfigValue[]> };
  simulators: PreviewSimulators;
  logger?: Logger | false | undefined;
}) {
  const { db, clock, simulators, logger } = deps;

  /** Setting drafts the viewer may read (config:read: a value's own text), as they are. */
  async function settingDrafts(ids: readonly string[], viewer: PreviewViewer) {
    if (ids.length === 0) return [];
    if (!has(viewer, 'config:read')) throw forbidden('Previewing a setting needs config:read.');
    const rows = await deps.settings.valuesById(db, ids);
    for (const id of ids) {
      const row = rows.find((r) => r.id === id);
      if (!row) throw notFound();
      if (row.status !== 'draft') throw notDraft(id);
    }
    return rows;
  }

  async function itemDrafts(ids: readonly string[]) {
    if (ids.length === 0) return [];
    const rows = await db
      .select()
      .from(configItems)
      .where(inArray(configItems.id, [...ids]));
    const known = new Set(deps.kinds().map((k) => k.kind));
    for (const id of ids) {
      const row = rows.find((r) => r.id === id);
      if (!row) throw notFound();
      if (row.status !== 'draft') throw notDraft(id);
      if (!known.has(row.kind)) {
        throw new AppError('ITEM_KIND_UNKNOWN', 409, 'This kind is not in this release.');
      }
    }
    return rows;
  }

  function ruleDrafts(rules: readonly ProposedRule[], viewer: PreviewViewer) {
    if (rules.length === 0) return [];
    if (!has(viewer, 'pricing:read'))
      throw forbidden('Previewing a pricing rule needs pricing:read.');
    const problems = rules.flatMap((r, i) => ruleProblems(r).map((p) => `pricingRules.${i}: ${p}`));
    if (problems.length > 0) throw invalid(problems);
    return rules.map((r) => ({
      ...r,
      effectiveFrom: r.effectiveFrom === null ? null : new Date(r.effectiveFrom).toISOString(),
    }));
  }

  /** One simulator's effects; its failure is an effect of its own, never the preview's. */
  async function attempt(
    effect: string,
    draft: string | null,
    label: string,
    work: () => Promise<PreviewEffect[]>,
  ): Promise<PreviewEffect[]> {
    try {
      return await work();
    } catch (err) {
      const code = err instanceof AppError ? err.code : 'PREVIEW_FAILED';
      if (logger) logger.warn({ err, effect, draft }, 'a preview effect failed');
      return [failedEffect(effect, draft, label, code)];
    }
  }

  async function effectsOf(
    values: readonly ConfigValue[],
    items: readonly ConfigItem[],
    rules: readonly ProposedRule[],
    viewer: PreviewViewer,
  ): Promise<PreviewEffect[]> {
    const effects: PreviewEffect[] = [];
    const { money, settings } = simulators;
    if (money && (values.length > 0 || rules.length > 0)) {
      const run = () => money({ settings: values, rules }, viewer);
      effects.push(...(await attempt('documents', null, 'Open documents re-priced', run)));
    }
    if (settings && values.length > 0) {
      const run = () => settings(values);
      effects.push(...(await attempt('settings', null, 'Policies and golden cases', run)));
    }
    for (const item of items) {
      const simulate = simulators.items?.[item.kind];
      if (!simulate) continue;
      const draft = itemDraftKey(item.id);
      const run = async () => (await simulate(item, viewer)).map((e) => ({ ...e, draft }));
      effects.push(...(await attempt(item.kind, draft, item.key, run)));
    }
    return effects;
  }

  return {
    /** §10.2: the drafts' effects, worked out now and kept; the second person reads them later. */
    async create(input: PreviewInput, viewer: PreviewViewer): Promise<ConfigPreview> {
      const total = input.settings.length + input.items.length + input.pricingRules.length;
      if (total === 0 || total > MAX_PREVIEW_DRAFTS) {
        throw invalid([`name 1 to ${MAX_PREVIEW_DRAFTS} drafts`]);
      }
      // Drafts are read by id, one row each: a draft named twice is refused before it is read.
      const named = [...input.settings.map(settingDraftKey), ...input.items.map(itemDraftKey)];
      if (new Set(named).size !== named.length) throw invalid(['a draft is named twice']);
      const values = await settingDrafts(input.settings, viewer);
      const items = await itemDrafts(input.items);
      const rules = ruleDrafts(input.pricingRules, viewer);
      const drafts: PreviewDraft[] = [
        ...values.map((v) => ({
          type: 'setting' as const,
          id: v.id,
          key: v.key,
          scope: v.scope,
          validFrom: v.validFrom?.toISOString() ?? null,
        })),
        ...items.map((i) => ({
          type: 'item' as const,
          id: i.id,
          kind: i.kind,
          key: i.key,
          revision: i.revision,
        })),
        ...rules.map((r) => ({ type: 'pricing_rule' as const, ...r })),
      ];
      const keys = drafts.map(draftKeyOf);
      if (new Set(keys).size !== keys.length) throw invalid(['a draft is named twice']);
      const effects = await effectsOf(values, items, rules, viewer);
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(configPreviews)
          .values({
            id: newId('cpv'),
            drafts,
            draftKeys: keys,
            effects,
            requestedBy: viewer.id,
            requestedAt: clock.now(),
          })
          .returning();
        await writeAudit(
          tx,
          {
            actor: { type: 'staff', id: viewer.id },
            action: 'customise.preview.made',
            aggregate: { type: 'config_preview', id: row!.id },
            // What was previewed, never what it found (samples stay in the preview).
            after: { drafts: keys, effects: effects.length },
            ...(viewer.requestId ? { requestId: viewer.requestId } : {}),
          },
          clock,
        );
        return row!;
      });
    },

    /**
     * One preview as it was kept, to a viewer who could have made it: a setting's draft needs
     * `config:read` and a pricing rule `pricing:read`, as at `create`.
     */
    async get(id: string, viewer: PreviewViewer): Promise<ConfigPreview> {
      const [row] = await db.select().from(configPreviews).where(eq(configPreviews.id, id));
      if (!row) throw new AppError('NOT_FOUND', 404, 'No such preview.');
      const names = (type: PreviewDraft['type']) => row.drafts.some((d) => d.type === type);
      if (names('setting') && !has(viewer, 'config:read')) {
        throw forbidden('Reading a preview of a setting needs config:read.');
      }
      if (names('pricing_rule') && !has(viewer, 'pricing:read')) {
        throw forbidden('Reading a preview of a pricing rule needs pricing:read.');
      }
      return row;
    },
  };
}

export type Previews = ReturnType<typeof createPreviews>;
