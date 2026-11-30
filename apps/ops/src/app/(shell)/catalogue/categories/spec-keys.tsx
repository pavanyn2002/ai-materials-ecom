// "Interchangeable when these match" (docs/design/alternatives.md §2, §3): a checkbox per attribute
// the category has, its own and inherited, saved as its spec keys. Staff who only read the
// catalogue see the same form, disabled.
// In the admin's look (TF-UI-40): a card on the category's page, its attributes as checks.
import {
  CHECK,
  CHECK_BOX,
  CODE,
  FIELDSET,
  HINT,
  LEGEND,
  STEP_FORM,
} from '../../../../components/ds';
import { Button, Card } from '../../../../components/kit';
import { attributeNote, MAX_SPEC_KEYS, type CategoryAttribute } from '../../../../lib/spec-keys';
import { saveSpecKeys } from './actions';

export function SpecKeysForm({
  categoryId,
  attributes,
  specKeys,
  canManage,
}: {
  categoryId: string;
  attributes: readonly CategoryAttribute[];
  specKeys: readonly string[];
  canManage: boolean;
}) {
  const chosen = new Set(specKeys);
  return (
    <Card
      title="Interchangeable when these match"
      description={`Products of this category with equal values for the attributes ticked here are offered as alternatives when one cannot be bought. Tick none to offer no alternatives; at most ${MAX_SPEC_KEYS}.`}
    >
      {attributes.length === 0 ? (
        <p className={HINT}>
          This category has no attributes, its own or inherited, so its products cannot be matched.
        </p>
      ) : (
        <form action={saveSpecKeys} aria-label="Interchangeable attributes" className={STEP_FORM}>
          <input type="hidden" name="categoryId" value={categoryId} />
          <fieldset className={FIELDSET} disabled={!canManage}>
            <legend className={LEGEND}>Match on</legend>
            {attributes.map((a) => {
              const note = attributeNote(a);
              return (
                <label key={a.key} className={CHECK}>
                  <input
                    type="checkbox"
                    name="specKey"
                    value={a.key}
                    defaultChecked={chosen.has(a.key)}
                    className={CHECK_BOX}
                  />
                  <span className="min-w-0">
                    {a.label} <code className={CODE}>{a.key}</code>
                    {note ? <span className="text-ink-muted"> · {note}</span> : null}
                  </span>
                </label>
              );
            })}
          </fieldset>
          {canManage ? (
            <Button type="submit">Save</Button>
          ) : (
            <p className={HINT}>Your role can see this category but not change it.</p>
          )}
        </form>
      )}
    </Card>
  );
}
