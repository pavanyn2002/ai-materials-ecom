// A stage template revision in words (adaptability.md §5.1), on its history page: each stage with
// its state, SLA, audience and what it asks, so staff need not read the JSON. In the admin's
// look (TF-UI-31): a numbered list in the revision's panel.
import { CODE, SUB_TITLE } from '../../../../../components/ds';
import { stageLines } from '../../../../../lib/stage-template';

export function StageLines({ body, itemKey }: { body: unknown; itemKey: string }) {
  const lines = stageLines(body, itemKey);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className={SUB_TITLE}>Stages</h3>
      <ol className="flex list-decimal flex-col gap-2 ps-5 text-sm leading-relaxed text-ink">
        {lines.map((line) => (
          <li key={line.code}>
            <strong>{line.title}</strong> <code className={CODE}>{line.code}</code>
            {line.details.length > 0 && (
              <ul className="mt-1 flex list-disc flex-col gap-0.5 ps-5 text-ink-muted">
                {line.details.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
