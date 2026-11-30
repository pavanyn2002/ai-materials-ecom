// The referral programme's parts (growth.md §2, G6): what it gives in sentences, its values in
// words for staff who only read it, and the form that saves a new version for growth:manage, each
// field grouped and worded as FIELD_WORDS has it. Server components.
// In the admin's look (TF-UI-40): the groups as fieldsets on the kit, the summary as a list.
import { FIELDSET, HINT, LEGEND, SUB_TITLE } from '../../../../../components/ds';
import { Button, Input } from '../../../../../components/kit';
import { Facts } from '../../../../../components/order-parts';
import {
  FIELD_GROUPS,
  FIELD_WORDS,
  programmeFacts,
  programmeSummary,
  programmeValues,
  type Programme,
} from '../../../../../lib/growth';
import { saveProgramme } from './actions';

/** The form: its groups one under the other, the button last. */
// i18n-ignore: class names
const FORM = 'flex min-w-0 flex-col items-stretch gap-6';

export function ProgrammeSummary({ programme }: { programme: Programme }) {
  return (
    <ul className="flex list-disc flex-col gap-3 pl-5 text-sm leading-relaxed text-ink">
      {programmeSummary(programme).map((sentence) => (
        <li key={sentence}>{sentence}</li>
      ))}
    </ul>
  );
}

/** The values in words, grouped as the form groups them. */
export function ProgrammeFacts({ programme }: { programme: Programme }) {
  const facts = programmeFacts(programme);
  return (
    <div className="flex flex-col gap-5">
      {FIELD_GROUPS.map((group) => (
        <section key={group.title} className="flex flex-col gap-2">
          <h3 className={SUB_TITLE}>{group.title}</h3>
          <Facts rows={group.fields.map((name) => [FIELD_WORDS[name].label, facts[name]])} />
        </section>
      ))}
    </div>
  );
}

/** A new version of the programme, from the one the page showed (STALE if it moved on). */
export function ProgrammeForm({ programme }: { programme: Programme }) {
  const values = programmeValues(programme);
  return (
    <form action={saveProgramme} className={FORM}>
      <input type="hidden" name="version" value={programme.version} />
      {FIELD_GROUPS.map((group) => (
        <fieldset key={group.title} className={FIELDSET}>
          <legend className={LEGEND}>{group.title}</legend>
          {group.fields.map((name) => {
            const words = FIELD_WORDS[name];
            return (
              <Input
                key={name}
                label={words.label}
                name={name}
                required
                inputMode={words.rupees ? 'decimal' : 'numeric'}
                autoComplete="off"
                defaultValue={values[name]}
                hint={words.hint}
              />
            );
          })}
        </fieldset>
      ))}
      <div className="flex flex-col items-start gap-3">
        <p className={HINT}>
          Saving makes version {programme.version + 1}. Referrals and points already made keep the
          terms they had; new ones follow these.
        </p>
        <Button type="submit">Save the programme</Button>
      </div>
    </form>
  );
}
