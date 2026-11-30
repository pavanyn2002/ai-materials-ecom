// The generic "Custom fields" section of an Ops record page (adaptability.md §6.1, R3-25): the
// values of the fields this staff member reads, and a form for those they write. core-api strips
// what they may not read; nothing shows when the record type has no field for them. TP-20: an
// answer given under an older revision of its question says so, with the question's label then,
// and the record's changes (who, when, what; a personal value only "changed") are listed. In
// The admin's look (TF-UI-30): a kit Card, so a `data-ds` root on a legacy page too.
import Link from 'next/link';
import { customFieldsApi } from '../app/(shell)/custom-fields/data';
import {
  CHANGED_BY,
  changeText,
  RECORD_ID,
  recordTypeOf,
  valueText,
  type AnsweredUnder,
  type CustomFieldDef,
  type CustomFieldValue,
  type CustomRecordName,
  type FieldChange,
} from '../lib/custom-fields';
import { can, type Staff } from '../lib/server';
import { CustomValuesForm } from './custom-values-form';
import { Disclosure, Facts, Muted, ROW_LINK } from './ds';
import { Card, TableScroll } from './kit';

const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;

const when = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});

/** G6: an answer given under an older revision of its question, with the label it had then. */
function AnsweredNote({ pin }: { pin: AnsweredUnder | undefined }) {
  if (!pin?.editedSince) return null;
  return (
    <small className="mt-0.5 block text-xs font-normal text-ink-muted">
      Answered under revision {pin.revision}
      {pin.labelThen ? <>, when the question read “{pin.labelThen}”</> : null}; the question has
      changed since.
    </small>
  );
}

/** G8: the record's answers' changes, newest first. */
function ChangeList({
  changes,
  fields,
}: {
  changes: readonly FieldChange[];
  fields: readonly CustomFieldDef[];
}) {
  if (changes.length === 0) return null;
  const byField = new Map(fields.map((f) => [f.field, f]));
  const label = `Changes to these fields (${changes.length})`;
  return (
    <Disclosure summary={label}>
      <TableScroll label={label} className="rounded-control border border-border">
        <table>
          <caption>{label}</caption>
          <thead>
            <tr>
              <th scope="col">When (IST)</th>
              <th scope="col">Field</th>
              <th scope="col">By</th>
              <th scope="col">What</th>
            </tr>
          </thead>
          <tbody>
            {changes.map((c, i) => (
              <tr key={`${c.at}-${c.field}-${i}`}>
                <td className="whitespace-nowrap">
                  <time dateTime={c.at}>{when.format(new Date(c.at))}</time>
                </td>
                <td>
                  {c.label} <span className="text-ink-muted">(revision {c.revision})</span>
                </td>
                <td>
                  {CHANGED_BY[c.by]}
                  {c.byId ? <span className="break-all text-ink-muted"> · {c.byId}</span> : null}
                </td>
                <td className="break-words">{changeText(byField.get(c.field), c)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </Disclosure>
  );
}

/** A value as the page shows it: files open in Ops' file route, links only over https. */
export function CustomValue({
  def,
  value,
}: {
  def: CustomFieldDef;
  value: CustomFieldValue | undefined;
}) {
  const text = valueText(def, value);
  if (text === '') return <span className="text-ink-muted">—</span>;
  if (def.type === 'attachment' && MEDIA_ID.test(text)) {
    return (
      <a href={`/files/${text}`} target="_blank" rel="noopener noreferrer" className={ROW_LINK}>
        Open the file
      </a>
    );
  }
  if (def.type === 'url' && text.startsWith('https://')) {
    return (
      <a
        href={text}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className={`${ROW_LINK} break-all`}
      >
        {text}
      </a>
    );
  }
  return <>{text}</>;
}

export async function CustomFieldsSection({
  staff,
  recordType,
  recordId,
  returnTo,
}: {
  staff: Staff;
  recordType: CustomRecordName;
  recordId: string;
  /** The page the section is on, shown again after a save. */
  returnTo: string;
}) {
  const record = recordTypeOf(recordType);
  // An id core-api never takes has no fields (and the client would throw on it).
  if (!record || !RECORD_ID.test(recordId) || !can(staff, record.staffRead)) return null;
  const api = customFieldsApi(staff.token);
  const [read, history] = await Promise.all([
    api.read(recordType, recordId),
    api.history(recordType, recordId),
  ]);
  if (!read.data) {
    // A record the API does not show (404) has no section; an outage says so.
    return read.status === 404 || read.status === 403 ? null : (
      <Card title="Custom fields">
        <Muted>Custom fields did not load. Refresh the page in a moment.</Muted>
      </Card>
    );
  }
  const { fields, values, answered = {} } = read.data;
  // The history is extra: when it does not load, the values still show.
  const changes = history.data?.changes ?? [];
  if (fields.length === 0) return null;
  const writable = can(staff, record.staffWrite) ? fields.filter((f) => f.writable) : [];
  return (
    <Card
      id="custom-fields"
      title="Custom fields"
      description="Extra facts on this record, defined under Customise. You see the ones your role reads."
    >
      <Facts
        items={fields.map((def) => ({
          key: def.key,
          label: def.label,
          value: (
            <>
              <CustomValue def={def} value={values[def.field]} />
              <AnsweredNote pin={answered[def.field]} />
            </>
          ),
        }))}
      />
      <ChangeList changes={changes} fields={fields} />
      {writable.length > 0 && (
        <Disclosure summary="Change them">
          <CustomValuesForm
            recordType={recordType}
            recordId={recordId}
            fields={writable}
            values={values}
            returnTo={returnTo}
          />
        </Disclosure>
      )}
      <Muted>
        <Link href={`/custom-fields/${recordType}`} className={ROW_LINK}>
          Find {record.label.toLowerCase()} by their custom fields
        </Link>
      </Muted>
    </Card>
  );
}
