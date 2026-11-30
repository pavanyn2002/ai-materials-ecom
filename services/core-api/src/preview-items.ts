// A definition draft's preview by kind (docs/design/adaptability.md §10.2; R3-37), each over the
// module that owns the kind and its own read: an approval policy's 30-day replay (R3-27), an
// automation's 7-day dry run (R3-29), a document template's sample renders and statutory text
// check (R3-30), a translation pack's coverage (R3-34), a stage template's work in flight (R3-20)
// and an enquiry line's open enquiries (R3-22). Samples are records' ids, places and figures.
import type { AppCoverage, I18nApp } from '@platform/contracts/i18n-manifest';
import type { DocumentKind } from '@platform/templating/documents';
import type { AutomationBody, Automations } from './modules/automations';
import {
  failedEffect,
  PREVIEW_SAMPLES,
  templatePreview,
  type ApprovalPolicyBody,
  type Approvals,
  type ConfigItem,
  type DocumentTemplateBody,
  type PreviewEffect,
  type PreviewViewer,
} from './modules/customise';
import type { Languages } from './modules/languages';

/** A rendered sample kept with a preview at most this long; longer pages show their checks only. */
const MAX_KEPT_HTML = 100_000;
export const effect = (
  kind: string,
  label: string,
  fields: Partial<PreviewEffect> & Pick<PreviewEffect, 'counts'>,
): PreviewEffect => ({
  effect: kind,
  draft: null,
  label,
  placed: false,
  samples: [],
  truncated: false,
  notes: [],
  ...fields,
});

/** §6.2: the process's approvals of the last 30 days re-decided under the draft. */
export async function replayEffect(approvals: Approvals, item: ConfigItem, viewer: PreviewViewer) {
  // Kept whole and filtered for each reader (samples carry their city, C7).
  const person = { id: viewer.id, permissions: viewer.permissions, cities: null };
  const r = await approvals.replay(item.key, item.body as ApprovalPolicyBody, person);
  return effect('approval_replay', 'The last 30 days replayed', {
    placed: true,
    counts: {
      total: r.total,
      autoApproved: r.autoApproved,
      asked: r.asked,
      undetermined: r.undetermined,
      changed: r.changed,
    },
    samples: r.samples.map((s) => ({
      ...s,
      requestedAt: s.requestedAt.toISOString(),
      amountPaise: s.amountPaise?.toString() ?? null,
    })),
    truncated: r.truncated,
    notes: [
      ...r.problems,
      'Requests that went straight through opened no approval and are not recorded, so they are not counted.',
    ],
  });
}

/** §6.3: the last 7 days' events matched and the actions that would have run (every city's). */
export async function dryRunEffect(
  dryRun: Automations['dryRun'],
  item: ConfigItem,
  viewer: PreviewViewer,
): Promise<PreviewEffect> {
  const label = 'The last 7 days dry-run';
  if (viewer.cities !== null) return failedEffect('dry_run', null, label, 'AUTOMATIONS_SCOPED');
  const d = await dryRun.run(item.body as AutomationBody, item.key, viewer);
  return effect('dry_run', label, {
    // Records of every city without one on the run: readers scoped to cities see none (C7).
    placed: true,
    counts: {
      examined: d.examined,
      caused: d.caused,
      matched: d.matched,
      overBudget: d.overBudget,
    },
    samples: d.runs.slice(0, PREVIEW_SAMPLES).map((run) => ({
      ...run,
      occurredAt: run.occurredAt.toISOString(),
    })),
    truncated: d.truncated,
    notes: ['Records are read as they are now; other rules’ runs are not replayed.'],
  });
}

/** §6.4: the template over each of its kind's samples, with the statutory text check. */
export function renderEffect(documents: readonly DocumentKind[], item: ConfigItem): PreviewEffect {
  const body = item.body as DocumentTemplateBody;
  const document = documents.find((d) => d.kind === body.documentKind);
  const label = 'Sample renders';
  if (!document) return failedEffect('document_render', null, label, 'NOT_FOUND');
  const renders = document.samples
    .slice(0, PREVIEW_SAMPLES)
    .map((_, i) => ({ sample: i, ...templatePreview(document, body.html, i) }));
  return effect('document_render', label, {
    counts: {
      samples: renders.length,
      withProblems: renders.filter((r) => r.problems.length > 0).length,
    },
    samples: renders.map((r, i) => ({
      sample: r.sample,
      problems: r.problems,
      // The first page as printed, when it fits beside the others.
      html: i === 0 && r.html !== null && r.html.length <= MAX_KEPT_HTML ? r.html : null,
    })),
    notes: [
      'The statutory check reads the printed page’s visible text, every optional block both ways; the PDF is made when a document is issued.',
    ],
  });
}

/** §9: what the pack translates of each app, and the pages with the most keys left in English. */
export function coverageEffect(
  languages: Pick<Languages, 'check'>,
  item: ConfigItem,
): PreviewEffect {
  const checked = languages.check(item.body);
  const label = 'Coverage';
  if (!checked.coverage) {
    return effect('pack_coverage', label, { counts: {}, notes: checked.problems.slice(0, 10) });
  }
  const apps = Object.entries(checked.coverage) as [I18nApp, AppCoverage][];
  const pages = apps
    .flatMap(([app, c]) =>
      Object.entries(c.namespaces).map(([namespace, n]) => ({
        app,
        namespace,
        translated: n.translated,
        total: n.total,
        missing: n.missing.length,
        keys: n.missing.slice(0, 10),
      })),
    )
    .filter((p) => p.missing > 0)
    .sort((a, b) => b.missing - a.missing);
  return effect('pack_coverage', label, {
    counts: Object.fromEntries(apps.map(([app, c]) => [`${app}Percent`, c.percent])),
    samples: pages.slice(0, PREVIEW_SAMPLES),
    truncated: pages.length > PREVIEW_SAMPLES,
    notes: checked.problems.slice(0, 10),
  });
}
