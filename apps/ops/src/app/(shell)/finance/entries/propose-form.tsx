'use client';
// The propose form: a kind, a description, and lines that must balance. The totals and the first
// problem update as Finance types; the server checks the same rules again (lib/finance.ts).
// In the admin's look (TF-UI-40): a card of the kit's fields, each line a row of its four
// fields from a wide screen (one under the other on a phone), the totals beside "Add a line".
import { useState, type FormEvent } from 'react';
import { Alert, FIELDSET, HINT, LEGEND } from '../../../../components/ds';
import {
  Button,
  Card,
  Input,
  Select,
  TextArea,
  type SelectOption,
} from '../../../../components/kit';
import {
  ENTRY_KIND_LABEL,
  ENTRY_KINDS,
  entryLines,
  MAX_LINES,
  type LineInput,
} from '../../../../lib/finance';
import { errorText } from '../../../../lib/messages';
import { rupees } from '../../../../lib/money';
import { proposeEntry } from './actions';

type Row = LineInput & { key: number };

const KIND_OPTIONS = ENTRY_KINDS.map((kind) => ({
  value: kind,
  label: ENTRY_KIND_LABEL[kind] ?? kind,
}));

/** A line's fields: one under the other on a phone, two by two, one row on a wide screen. */
// i18n-ignore: class names
const LINE_ROW =
  'grid grid-cols-1 items-end gap-3 border-t border-border pt-3 first-of-type:border-t-0 first-of-type:pt-0 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_auto]';

const emptyRow = (key: number): Row => ({ key, account: '', partyRef: '', debit: '', credit: '' });

export function ProposeForm({ accounts }: { accounts: SelectOption[] }) {
  const [kind, setKind] = useState('');
  const [rows, setRows] = useState<Row[]>([emptyRow(0), emptyRow(1)]);
  const [nextKey, setNextKey] = useState(2);
  const [tried, setTried] = useState(false);
  const reversal = kind === 'reversal';
  const check = entryLines(rows);
  const problem = !reversal && check.error ? errorText(check.error) : undefined;

  const change = (key: number, field: keyof LineInput, value: string) =>
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, [field]: value } : row)),
    );
  const add = () => {
    setRows((current) => [...current, emptyRow(nextKey)]);
    setNextKey((key) => key + 1);
  };
  const remove = (key: number) => setRows((current) => current.filter((row) => row.key !== key));
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    setTried(true);
    if (problem) event.preventDefault();
  };

  return (
    <Card
      id="propose"
      title="Propose an entry"
      description="Nothing posts until another Finance person approves it."
    >
      <form action={proposeEntry} onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
          <Select
            label="Kind"
            name="kind"
            required
            placeholder="Choose a kind"
            options={KIND_OPTIONS}
            value={kind}
            onChange={(event) => setKind(event.target.value)}
          />
          <TextArea
            label="Description"
            name="description"
            required
            minLength={5}
            maxLength={500}
            rows={2}
          />
        </div>
        {reversal ? (
          <Input
            label="Journal entry to reverse"
            name="reversesEntryId"
            required
            placeholder="je_…"
            hint="Its postings are mirrored exactly; no lines to type."
            fieldClassName="max-w-md"
          />
        ) : (
          <fieldset className={FIELDSET}>
            <legend className={LEGEND}>Lines: each a debit or a credit in rupees</legend>
            {rows.map((row, index) => (
              <div key={row.key} className={LINE_ROW}>
                <Select
                  label={`Line ${index + 1} account`}
                  name="account"
                  placeholder="Choose an account"
                  options={accounts}
                  value={row.account}
                  onChange={(event) => change(row.key, 'account', event.target.value)}
                />
                <Input
                  label={`Line ${index + 1} party, if the account has one`}
                  name="partyRef"
                  placeholder="org_…, usr_…"
                  value={row.partyRef}
                  onChange={(event) => change(row.key, 'partyRef', event.target.value)}
                />
                <Input
                  label={`Line ${index + 1} debit`}
                  name="debit"
                  inputMode="decimal"
                  value={row.debit}
                  onChange={(event) => change(row.key, 'debit', event.target.value)}
                />
                <Input
                  label={`Line ${index + 1} credit`}
                  name="credit"
                  inputMode="decimal"
                  value={row.credit}
                  onChange={(event) => change(row.key, 'credit', event.target.value)}
                />
                {rows.length > 2 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="w-fit"
                    onClick={() => remove(row.key)}
                  >
                    Remove line {index + 1}
                  </Button>
                )}
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={add}
                disabled={rows.length >= MAX_LINES}
              >
                Add a line
              </Button>
              <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                <div className="flex items-baseline gap-2">
                  <dt className="text-ink-muted">Debits</dt>
                  <dd className="font-semibold text-ink tabular-nums">
                    {rupees(check.debitPaise)}
                  </dd>
                </div>
                <div className="flex items-baseline gap-2">
                  <dt className="text-ink-muted">Credits</dt>
                  <dd className="font-semibold text-ink tabular-nums">
                    {rupees(check.creditPaise)}
                  </dd>
                </div>
              </dl>
            </div>
          </fieldset>
        )}
        {problem &&
          (tried ? (
            <Alert tone="danger">{problem}</Alert>
          ) : (
            <p className={HINT} role="status">
              {problem}
            </p>
          ))}
        <Button type="submit" className="w-fit">
          Propose entry
        </Button>
      </form>
    </Card>
  );
}
