// "What would this cost": the pricing preview (pricing.md §5) as a GET form, so a check can be
// shared as a link. core-api prices a quote and its release with the rules in force now. In
// The admin's look (TF-UI-31): it stays a form on the page, in a card beside its outcome.
import {
  CHECK,
  CHECK_BOX,
  CODE,
  FIELDSET,
  HINT,
  LEGEND,
  SUB_TITLE,
} from '../../../../components/ds';
import { Button, Input, Select, TextArea } from '../../../../components/kit';
import { rupees } from '../../../../lib/money';
import { previewLines } from '../../../../lib/pricing';

/** The preview's fields one under the other, the full width of their card. */
// i18n-ignore: class names
const PREVIEW_FORM = 'grid min-w-0 grid-cols-1 gap-4';

export interface PreviewFields {
  scopes: string;
  sacCode: string;
  lines: string;
  classification: string;
  interstate: boolean;
  hasPan: boolean;
  individualOrHuf: boolean;
  grossThisYear: string;
}

export interface PreviewResult {
  quote: Record<string, unknown>;
  release: Record<string, unknown>;
  rules: string[];
}

/** The TDS exemption as the public settings state it (R2-73); a null part is left unsaid. */
export interface TdsTerms {
  section: string | null;
  ceilingPaise: number | null;
}

const exemption = ({ section, ceilingPaise }: TdsTerms) =>
  `${section ? `the ${section} ` : 'the TDS '}exemption${ceilingPaise === null ? '' : ` up to ${rupees(String(ceilingPaise))}`}`;

export function PreviewForm({ fields, tds }: { fields: PreviewFields; tds: TdsTerms }) {
  return (
    <form method="get" action="/admin/pricing#preview" className={PREVIEW_FORM}>
      <input type="hidden" name="preview" value="1" />
      <Input
        label="Scopes, most specific first"
        name="scopes"
        required
        defaultValue={fields.scopes}
        hint="Up to 5, separated by commas: party:<org id>, service:<code>, category:<id>, default"
      />
      <Input
        label="SAC code of the service"
        name="sacCode"
        required
        inputMode="numeric"
        pattern="\d{2,8}"
        defaultValue={fields.sacCode}
        placeholder="995411"
      />
      <TextArea
        label="Line amounts, rupees excluding GST"
        name="lines"
        rows={3}
        required
        defaultValue={fields.lines}
        placeholder={'100000\n25000.50'}
        hint="One per line, at most two decimals."
      />
      <Select
        label="Vendor’s GST registration"
        name="classification"
        defaultValue={fields.classification}
        options={[
          { value: 'registered', label: 'Registered: the vendor charges GST' },
          { value: 'unregistered', label: 'Unregistered: GST under s.9(5) by the platform' },
        ]}
      />
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>Supply and payee</legend>
        <label className={CHECK}>
          <input
            type="checkbox"
            name="interstate"
            defaultChecked={fields.interstate}
            className={CHECK_BOX}
          />{' '}
          Inter-state (IGST)
        </label>
        <label className={CHECK}>
          <input
            type="checkbox"
            name="hasPan"
            defaultChecked={fields.hasPan}
            className={CHECK_BOX}
          />{' '}
          The payee has a PAN
        </label>
        <label className={CHECK}>
          <input
            type="checkbox"
            name="individualOrHuf"
            defaultChecked={fields.individualOrHuf}
            className={CHECK_BOX}
          />{' '}
          The payee is an individual or HUF
        </label>
      </fieldset>
      <Input
        label="Payee’s gross so far this financial year, rupees"
        name="grossThisYear"
        inputMode="decimal"
        defaultValue={fields.grossThisYear}
        placeholder="0"
        hint={`For ${exemption(tds)}`}
      />
      <Button type="submit" className="justify-self-start">
        Work it out
      </Button>
    </form>
  );
}

function Lines({ title, lines }: { title: string; lines: { label: string; value: string }[] }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className={SUB_TITLE}>{title}</h3>
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 text-sm tabular-nums">
        {lines.map((line) => (
          <div key={line.label} className="contents">
            <dt className="text-ink-muted">{line.label}</dt>
            <dd className="text-end text-ink">{line.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function PreviewOutcome({ result, tds }: { result: PreviewResult; tds: TdsTerms }) {
  const lines = previewLines(result);
  return (
    <div className="flex min-w-0 flex-col gap-5" role="status">
      <Lines title="The customer’s quote" lines={lines.quote} />
      <Lines title="The release to the payee" lines={lines.release} />
      {lines.tdsExempt && (
        <p className={HINT}>
          No TDS: an individual or HUF with a PAN, within {exemption(tds)} this year.
        </p>
      )}
      <p className={HINT}>
        Rules used: <code className={CODE}>{result.rules.join(', ')}</code>
      </p>
    </div>
  );
}
