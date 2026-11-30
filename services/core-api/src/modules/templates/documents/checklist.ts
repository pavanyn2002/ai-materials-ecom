// Checklist templates (docs/design/templates.md §2): inspection forms in R1, QC, snag and handover
// in R2. Rendering gives the form; with `answers` it also says whether a submission is complete.
import { z } from 'zod';
import { Title, type DocumentType } from './shared';

/** What a checklist is for; Projects reads `qc` and `handover` as a contract's Exhibit A. */
export const CHECKLIST_PURPOSES = [
  'inspection',
  'tasks',
  'qc',
  'handover',
  'snag',
  'safety',
] as const;
export type ChecklistPurpose = (typeof CHECKLIST_PURPOSES)[number];

const ItemKey = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'a lowercase key');

const Item = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('yes_no'), key: ItemKey, label: Title, required: z.boolean() }),
  z.object({
    kind: z.literal('number'),
    key: ItemKey,
    label: Title,
    required: z.boolean(),
    unit: z.string().trim().min(1).max(20),
  }),
  z.object({ kind: z.literal('text'), key: ItemKey, label: Title, required: z.boolean() }),
  z.object({
    kind: z.literal('photo'),
    key: ItemKey,
    label: Title,
    required: z.boolean(),
    minPhotos: z.number().int().min(1).max(20).default(1),
  }),
  /** A signature drawn on the device, kept as an image (field-mode.md F3). */
  z.object({ kind: z.literal('signature'), key: ItemKey, label: Title, required: z.boolean() }),
  z.object({
    kind: z.literal('choice'),
    key: ItemKey,
    label: Title,
    required: z.boolean(),
    options: z.array(z.string().trim().min(1).max(80)).min(2).max(20),
  }),
]);
type Item = z.infer<typeof Item>;

export const ChecklistContent = z
  .object({
    /**
     * `tasks`: a vendor's task list for a milestone (crew-attendance.md C6). `qc` and `handover`:
     * a milestone's quality checklist, its contract's Exhibit A; `snag`: common snags the
     * customer's form offers (qc-snags-handover.md §3). `safety`: a site safety checklist, each
     * item passed, failed or not applicable on site (site-safety.md S8, FG-25). All but
     * `inspection` hold yes/no items.
     */
    purpose: z.enum(CHECKLIST_PURPOSES),
    sections: z
      .array(z.object({ title: Title, items: z.array(Item).min(1).max(60) }))
      .min(1)
      .max(20),
  })
  .refine(
    (list) => {
      const keys = list.sections.flatMap((s) => s.items.map((i) => i.key));
      return new Set(keys).size === keys.length;
    },
    { message: 'Each item needs its own key.', path: ['sections'] },
  )
  .refine(
    (list) =>
      list.purpose === 'inspection' ||
      list.sections.every((s) => s.items.every((i) => i.kind === 'yes_no')),
    { message: 'A task, quality or snag list holds yes/no items only.', path: ['sections'] },
  );
export type ChecklistContent = z.infer<typeof ChecklistContent>;

/** Answers by item key: yes/no, a number, text, photo media ids, or the chosen option. */
const Answer = z.union([z.boolean(), z.number(), z.string(), z.array(z.string())]);
export const ChecklistVariables = z.object({ answers: z.record(ItemKey, Answer).optional() });
export type ChecklistVariables = z.infer<typeof ChecklistVariables>;

const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;

type Problem = {
  key: string;
  problem: 'missing' | 'wrong_kind' | 'too_few_photos' | 'not_an_option';
};

function checkAnswer(item: Item, answer: unknown): Problem['problem'] | null {
  switch (item.kind) {
    case 'yes_no':
      return typeof answer === 'boolean' ? null : 'wrong_kind';
    case 'number':
      return typeof answer === 'number' && Number.isFinite(answer) ? null : 'wrong_kind';
    case 'text':
      return typeof answer === 'string' && answer.trim() ? null : 'wrong_kind';
    case 'photo':
      if (!Array.isArray(answer) || !answer.every((id) => MEDIA_ID.test(id))) return 'wrong_kind';
      return answer.length >= item.minPhotos ? null : 'too_few_photos';
    case 'choice':
      return typeof answer === 'string' && item.options.includes(answer) ? null : 'not_an_option';
    case 'signature':
      return typeof answer === 'string' && MEDIA_ID.test(answer) ? null : 'wrong_kind';
  }
}

export function renderChecklist(content: ChecklistContent, variables: ChecklistVariables) {
  const items = content.sections.flatMap((s) => s.items);
  const form = {
    purpose: content.purpose,
    itemCount: items.length,
    requiredCount: items.filter((i) => i.required).length,
    sections: content.sections,
  };
  if (!variables.answers) return form;
  const answers = variables.answers;
  const problems: Problem[] = items.flatMap((item) => {
    const answer = answers[item.key];
    if (answer === undefined) return item.required ? [{ key: item.key, problem: 'missing' }] : [];
    const problem = checkAnswer(item, answer);
    return problem ? [{ key: item.key, problem }] : [];
  });
  return { ...form, submission: { complete: problems.length === 0, problems } };
}

export const CHECKLIST: DocumentType<
  ChecklistContent,
  ChecklistVariables,
  ReturnType<typeof renderChecklist>
> = {
  content: ChecklistContent,
  variables: ChecklistVariables,
  render: renderChecklist,
};
