// An approval policy revision in words (adaptability.md §6.2; R3-27), on its history card: each
// rule with its conditions, and either "approved automatically" or its stages with who decides,
// the SLA and the escalation, so a second admin reads what they activate without the JSON. In
// The admin's look (TF-UI-31): a numbered list in the revision's panel.
import { HINT } from '../../../../../components/ds';
import {
  conditionText,
  draftFromBody,
  type ApproverDraft,
  type StageDraft,
} from '../../../../../lib/approval-policy';

const approverWords = (a: ApproverDraft) =>
  a.type === 'staff'
    ? `staff ${a.staff}`
    : `holders of ${a.permission}${a.inRecordCity ? ' in the record’s city' : ''}`;

function stageWords(s: StageDraft, n: number): string {
  const name = `stage ${n}${s.label ? ` (${s.label})` : ''}`;
  const who = s.approvers.map(approverWords).join(' or ');
  const need = s.need === '1' ? '' : `${s.need} of `;
  const escalate = s.escalate ? `, then ${approverWords(s.escalateTo)} past it` : '';
  return `${name}: ${need}${who}, SLA ${s.slaHours} h${escalate}`;
}

export function PolicyLines({ body }: { body: unknown }) {
  const listed = (body as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(listed) || listed.length === 0) {
    return <p className={HINT}>No rule: the coded approver alone decides, as shipped.</p>;
  }
  const { rules } = draftFromBody(body);
  return (
    <ol className="flex list-decimal flex-col gap-2 ps-5 text-sm leading-relaxed text-ink">
      {rules.map((r, i) => (
        <li key={i}>
          <strong>{r.label || `Rule ${i + 1}`}</strong> ({conditionText(r)}):{' '}
          {r.autoApprove
            ? 'approved automatically, the coded approver alone'
            : r.stages.map((s, j) => stageWords(s, j + 1)).join('; ')}
        </li>
      ))}
    </ol>
  );
}
