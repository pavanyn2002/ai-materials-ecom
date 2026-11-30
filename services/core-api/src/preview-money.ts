// A preview's open documents (docs/design/adaptability.md §10.2, C3; R3-37): what proposed
// commission and platform-fee rules, and setting drafts laid over the register (GST on the
// platform's fees), would change on documents not yet made, priced as Pricing prices them (`ruleAt`
// as `resolveRule`, `platformFee`, `commissionOf`) once every draft has started. Commission is
// taken when held money is released, so it reaches every checkout waiting for payment, every quote
// not accepted and every release still to come; a platform fee is fixed when a milestone is funded.
// Contracts already drawn up keep their price, GST and schedule (C3). Read only, in one read-only
// transaction with a statement timeout; at most 500 documents of each kind are looked at.
import type { Db, Tx } from '@platform/outbox';
import { inArray, sql } from 'drizzle-orm';
import type { PreviewEffect, ProposedRule } from './modules/customise';
import { feeGstBpsAt, pricingRules, ruleAt, type RuleKind, type RuleRow } from './modules/pricing';
import {
  overlayReader,
  type ActiveRow,
  type ConfigValue,
  type SettingDefinition,
  type SettingsReader,
} from './modules/settings';
import type { MaterialsReaders, ProjectsReaders } from './editions/readers';
import type { MoneyPricer } from './preview-money-rules';

/** "29 Nov 2026, 5:09 am IST": the moment as Ops shows its times, for the people reading it. */
export const indiaMoment = (at: Date): string =>
  `${new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  })
    .format(at)
    .replace('Sept', 'Sep')} IST`;

/** Rules read at most: configuration, a few hundred in practice. */
const RULES_READ = 10_000;

export interface MoneyDeps {
  db: Db;
  now: () => Date;
  /** The register's rows with these laid over them (`overlayOf`). */
  reader: (extra: readonly ActiveRow[]) => SettingsReader;
  /** A category and its ancestors, nearest first (commission's scopes, pricing.md §6). */
  categoryPath: (categoryId: string) => Promise<string[]>;
  /** A service's categories, nearest first: its group (commission's scopes, pricing.md §6). */
  serviceCategoryPath: (serviceCode: string) => Promise<string[]>;
  /** Each product's open documents re-priced (editions.md §4.2); none of an absent product. */
  goods: MaterialsReaders['previews'];
  work: ProjectsReaders['previews'];
}

/** The reader a preview lays drafts over: the register's own rows (this instance's copy). */
export const overlayOf =
  (settings: {
    definitions(): SettingDefinition[];
    activeRows(key: string): readonly ActiveRow[];
  }) =>
  (extra: readonly ActiveRow[]): SettingsReader =>
    overlayReader(
      new Map(settings.definitions().map((d) => [d.key, d])),
      (key) => settings.activeRows(key),
      extra,
    );

/** A proposed rule's start: its own, or now for one from when it is added. */
const startOf = (rule: ProposedRule, now: Date): Date =>
  rule.effectiveFrom === null ? now : new Date(rule.effectiveFrom);

const proposedRow = (rule: ProposedRule, now: Date): RuleRow => ({
  kind: rule.kind as RuleKind,
  scope: rule.scope,
  rateBps: rule.rateBps,
  amountPaise: rule.amountPaise === null ? null : BigInt(rule.amountPaise),
  effectiveFrom: startOf(rule, now),
});

/** When every draft has started (and not before now): the instant both prices are taken at. */
function pricedAt(values: readonly ConfigValue[], rules: readonly ProposedRule[], now: Date) {
  const starts = [
    ...values.map((v) => v.validFrom?.getTime() ?? now.getTime()),
    ...rules.map((r) => startOf(r, now).getTime()),
  ];
  return new Date(Math.max(now.getTime(), ...starts));
}

const readRules = async (tx: Tx): Promise<RuleRow[]> =>
  tx
    .select({
      kind: pricingRules.kind,
      scope: pricingRules.scope,
      rateBps: pricingRules.rateBps,
      amountPaise: pricingRules.amountPaise,
      effectiveFrom: pricingRules.effectiveFrom,
    })
    .from(pricingRules)
    .where(inArray(pricingRules.kind, ['commission', 'platform_fee']))
    .limit(RULES_READ);

async function pricerIn(
  tx: Tx,
  deps: MoneyDeps,
  values: readonly ConfigValue[],
  rules: readonly ProposedRule[],
): Promise<MoneyPricer> {
  const now = deps.now();
  const at = pricedAt(values, rules, now);
  const rows = await readRules(tx);
  // Proposed first: at the same start as a row, the proposal is the one a preview prices with.
  const withDrafts = [...rules.map((r) => proposedRow(r, now)), ...rows];
  const extra: ActiveRow[] = values.map((v) => ({
    id: v.id,
    key: v.key,
    scope: v.scope,
    value: v.value,
    validFrom: v.validFrom ?? at,
  }));
  const gst = {
    inForce: feeGstBpsAt(deps.reader([]), at),
    withDrafts: feeGstBpsAt(deps.reader(extra), at),
  };
  const gstChanges = gst.inForce !== gst.withDrafts;
  const pick = (kind: RuleKind, scopes: readonly string[], drafts: boolean) =>
    ruleAt(drafts ? withDrafts : rows, kind, scopes, at);
  return {
    at,
    commissionBps(scopes, drafts) {
      const rule = pick('commission', scopes, drafts);
      if (!rule || rule.rateBps === null) return null;
      return BigInt(rule.rateBps);
    },
    feeRule(scopes, drafts) {
      const rule = pick('platform_fee', scopes, drafts);
      if (!rule) return undefined;
      return rule.rateBps !== null
        ? { rateBps: BigInt(rule.rateBps) }
        : { amountPaise: rule.amountPaise ?? 0n };
    },
    feeGstBps: (drafts) => (drafts ? gst.withDrafts : gst.inForce),
    commissionChanges: rules.some((r) => r.kind === 'commission') || gstChanges,
    feeChanges: rules.some((r) => r.kind === 'platform_fee') || gstChanges,
  };
}

const NOTHING: PreviewEffect = {
  effect: 'documents',
  draft: null,
  label: 'Open documents',
  placed: false,
  counts: {},
  samples: [],
  truncated: false,
  notes: [
    'These drafts change no commission, platform fee or GST on them, which is what a preview re-prices open documents with; their other effects are below.',
  ],
};

/** §10.2's open documents, re-priced with the drafts laid over once they have all started. */
export function previewMoney(deps: MoneyDeps) {
  return (input: {
    settings: readonly ConfigValue[];
    rules: readonly ProposedRule[];
  }): Promise<PreviewEffect[]> =>
    deps.db.transaction(async (tx) => {
      await tx.execute(sql`set transaction read only`);
      await tx.execute(sql`set local statement_timeout = '15s'`);
      const pricer = await pricerIn(tx, deps, input.settings, input.rules);
      if (!pricer.commissionChanges && !pricer.feeChanges) return [NOTHING];
      const note = `Priced as at ${indiaMoment(pricer.at)}, once every draft has started: with what is in force then, and with the drafts.`;
      return [
        ...(await deps.goods.moneyEffects(tx, pricer, deps.categoryPath, note)),
        ...(await deps.work.moneyEffects(tx, pricer, deps.serviceCategoryPath, note)),
      ];
    });
}
