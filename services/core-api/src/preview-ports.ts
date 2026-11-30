// Previews' simulators (docs/design/adaptability.md §10.2; R3-37), wired over the modules that own
// each change as the other ports files are: open documents re-priced (preview-money.ts), the
// policy versions setting drafts bump (C7) and the golden cases of the packs in force run with
// them laid over the register (S5), and each definition kind's own (preview-items.ts). A kind not
// listed has nothing to show beyond its draft.
import type { Db } from '@platform/outbox';
import type { DocumentKind } from '@platform/templating/documents';
import type { Automations } from './modules/automations';
import type {
  Approvals,
  CustomiseReader,
  PreviewEffect,
  PreviewSimulators,
} from './modules/customise';
import type { Languages } from './modules/languages';
import {
  policyBumps,
  type ActiveRow,
  type ConfigValue,
  type RulePacks,
  type Settings,
} from './modules/settings';
import { coverageEffect, dryRunEffect, renderEffect, replayEffect } from './preview-items';
import type { MaterialsReaders, ProjectsReaders } from './editions/readers';
import { overlayOf, previewMoney } from './preview-money';

export interface PreviewPortDeps {
  db: Db;
  now: () => Date;
  settings: Pick<Settings, 'definitions' | 'activeRows'>;
  customise: Pick<CustomiseReader, 'at'>;
  rulePacks: Pick<RulePacks, 'casesWith'>;
  approvals: Approvals;
  automations: Pick<Automations, 'dryRun'>;
  languages: Pick<Languages, 'check'>;
  documents: readonly DocumentKind[];
  /** A category and its ancestors, nearest first (Catalogue's). */
  categoryPath: (categoryId: string) => Promise<string[]>;
  /** A service's categories, nearest first: its group (Catalogue's). */
  serviceCategoryPath: (serviceCode: string) => Promise<string[]>;
  /** Each product's previews (editions.md §4.2): nothing to show of an absent product. */
  goods: MaterialsReaders['previews'];
  work: ProjectsReaders['previews'];
}

/** Setting drafts as rows in force from their start (now for one in force when activated). */
const asRows = (values: readonly ConfigValue[], now: Date): ActiveRow[] =>
  values.map((v) => ({
    id: v.id,
    key: v.key,
    scope: v.scope,
    value: v.value,
    validFrom: v.validFrom ?? now,
  }));

/** C7: the policy versions the drafts would publish, from their starts. */
function policyEffect(deps: PreviewPortDeps, rows: readonly ActiveRow[]): PreviewEffect {
  const byKey = new Map(deps.settings.definitions().map((d) => [d.key, d]));
  const bumps = policyBumps((key) => byKey.get(key), deps.settings.activeRows, rows);
  return {
    effect: 'policy_versions',
    draft: null,
    label: 'Published policies',
    placed: false,
    counts: { bumped: bumps.length },
    samples: bumps.map((b) => ({ ...b, at: b.at.toISOString() })),
    truncated: false,
    notes: [
      bumps.length > 0
        ? 'Activating publishes these versions from the same instant; customers see them on the policy pages.'
        : 'No published policy follows these values.',
    ],
  };
}

/** S5: the golden cases of the packs in force, with and without the drafts. */
async function goldenEffect(deps: PreviewPortDeps, rows: readonly ActiveRow[]) {
  const keys = new Set(rows.map((r) => r.key));
  const [before, after] = [
    await deps.rulePacks.casesWith([]),
    await deps.rulePacks.casesWith(rows),
  ];
  const cases = after.flatMap((pack, p) =>
    pack.cases.map((c, i) => ({
      pack: pack.pack,
      version: pack.version,
      name: c.name,
      check: c.check,
      pass: c.pass,
      passedBefore: before[p]?.cases[i]?.pass ?? null,
      readsDrafts: c.reads.some((key) => keys.has(key)),
      problems: c.problems.slice(0, 3),
    })),
  );
  const newlyFailing = cases.filter((c) => !c.pass && c.passedBefore === true).length;
  const shown = cases.filter((c) => !c.pass || c.readsDrafts);
  return {
    effect: 'golden_cases',
    draft: null,
    label: 'Golden cases of the rule packs in force',
    placed: false,
    counts: {
      cases: cases.length,
      failing: cases.filter((c) => !c.pass).length,
      newlyFailing,
      readingDrafts: cases.filter((c) => c.readsDrafts).length,
    },
    samples: [...shown.filter((c) => !c.pass), ...shown.filter((c) => c.pass)].slice(0, 20),
    truncated: shown.length > 20,
    notes:
      after.length === 0
        ? ['No rule pack is in force, so there are no golden cases to run.']
        : [
            'Each case at its own date, as at the pack’s activation, with the drafts from their starts.',
          ],
  } satisfies PreviewEffect;
}

export function previewSimulators(deps: PreviewPortDeps): PreviewSimulators {
  const money = previewMoney({
    db: deps.db,
    now: deps.now,
    reader: overlayOf(deps.settings),
    categoryPath: deps.categoryPath,
    serviceCategoryPath: deps.serviceCategoryPath,
    goods: deps.goods,
    work: deps.work,
  });
  return {
    money: (input) => money(input),
    async settings(values) {
      const rows = asRows(values, deps.now());
      return [policyEffect(deps, rows), await goldenEffect(deps, rows)];
    },
    items: {
      approval_policy: async (item, viewer) => [await replayEffect(deps.approvals, item, viewer)],
      automation: async (item, viewer) => [
        await dryRunEffect(deps.automations.dryRun, item, viewer),
      ],
      document_template: async (item) => [renderEffect(deps.documents, item)],
      translation_pack: async (item) => [coverageEffect(deps.languages, item)],
      stage_template: (item) => deps.work.stageEffect(deps.customise, item),
      enquiry_line: (item) => deps.work.enquiriesEffect(item),
    },
  };
}
