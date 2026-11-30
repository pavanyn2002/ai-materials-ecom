'use client';
// The bulk upload's working part (seller-hub.md §4.1, S5): the file is read here, its own problems
// shown at once; "Check the file" is the dry run, "Apply" lists the rows, and the report keeps
// every row on the seller's own line with what happened and why. The report downloads as CSV. A
// row that matched no product may be proposed for the catalogue from its line (Q6, R1-48). In
// the app's look (TF-UI-40): native controls at the hub's 40 px, the counts as coloured chips and
// the report in a table that scrolls in its own box. Sits inside a `data-ds` root (the panel).
import Link from 'next/link';
import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import {
  Alert,
  Badge,
  CELL_MAIN,
  CELL_SUB,
  CHECK,
  CHECK_BOX,
  CODE,
  FIELD,
  HINT,
  HUB_FILE_CONTROL,
  Muted,
  SECTION_TITLE,
  TABLE,
  TEXT_LINK,
  TONE_BADGE,
  TableBox,
  cn,
  hubCta,
} from '../../../../components/ds';
import type { CategoryChoice } from '../../../../components/proposal-fields';
import {
  buildReport,
  hasChanges,
  MATCHED_BY,
  OUTCOME,
  readUpload,
  reportCsv,
  sendable,
  type ParsedFile,
  type Report,
  type UploadResult,
} from '../../../../lib/bulk-upload';
import { count, plural } from '../../../../lib/format';
import { errorText } from '../../../../lib/messages';
import { proposalDraft } from '../../../../lib/proposals';
import { ProposeRow } from './propose-row';

type Phase = 'idle' | 'checking' | 'checked' | 'applying' | 'applied';
type ReportRow = Report['rows'][number];

/** Each count's colour: listed in green, no product in amber, not listed in red. */
// i18n-ignore: class names
const COUNT = 'rounded-full border px-3 py-1 text-sm';

/** What the file would do, or did, in counts. */
function Counts({ counts: c, applied }: { counts: Report['counts']; applied: boolean }) {
  const safe = cn(COUNT, 'border-success-border bg-success-bg text-success-fg');
  return (
    <ul aria-label="Counts" className="flex flex-wrap gap-2">
      <li className={safe}>
        <strong>{count(c.create)}</strong> {applied ? 'listed' : 'to list'}
      </li>
      <li className={safe}>
        <strong>{count(c.update)}</strong> {applied ? 'updated' : 'to update'}
      </li>
      <li className={cn(COUNT, 'border-border bg-surface-sunken text-ink')}>
        <strong>{count(c.unchanged)}</strong> unchanged
      </li>
      <li className={cn(COUNT, 'border-warning-border bg-warning-bg text-warning-fg')}>
        <strong>{count(c.unmatched)}</strong> no product found
      </li>
      <li className={cn(COUNT, 'border-danger-border bg-danger-bg text-danger-fg')}>
        <strong>{count(c.failed)}</strong> not listed
      </li>
    </ul>
  );
}

/** One row of the report: what the seller gave, what happened, our product and its problems. */
function ReportLine({
  row,
  orgId,
  canApply,
  categories,
}: {
  row: ReportRow;
  orgId: string;
  canApply: boolean;
  categories: readonly CategoryChoice[];
}) {
  const outcome = OUTCOME[row.outcome];
  const draft = canApply ? proposalDraft(row) : null;
  return (
    <tr>
      <td className={cn(TABLE.td, TABLE.num)}>{row.line}</td>
      <td className={cn(TABLE.td, 'min-w-48')}>
        <span className={CELL_MAIN}>{row.label}</span>
        {row.sellerSku ? <span className={CELL_SUB}>Yours: {row.sellerSku}</span> : null}
      </td>
      <td className={TABLE.td}>
        <Badge tone={TONE_BADGE[outcome.tone]}>{outcome.label}</Badge>
      </td>
      <td className={cn(TABLE.td, 'min-w-48')}>
        {row.sku ? (
          <>
            <span className={CELL_MAIN}>{row.title}</span>
            <span className={CELL_SUB}>
              <code className={CODE}>{row.sku}</code>
              {row.matchedBy ? ` · ${MATCHED_BY[row.matchedBy]}` : ''}
            </span>
          </>
        ) : (
          <span className={HINT}>—</span>
        )}
      </td>
      <td className={cn(TABLE.td, 'min-w-56')}>
        {row.problems.length === 0 ? (
          <span className={HINT}>None</span>
        ) : (
          <ul className="flex list-disc flex-col gap-1 pl-4 text-sm text-ink">
            {row.problems.map((p) => (
              <li key={`${p.field}:${p.code}`}>{p.message}</li>
            ))}
          </ul>
        )}
        {draft ? (
          <ProposeRow key={row.label} orgId={orgId} draft={draft} categories={categories} />
        ) : null}
      </td>
    </tr>
  );
}

function ReportTable({
  rows,
  orgId,
  canApply,
  categories,
}: {
  rows: readonly ReportRow[];
  orgId: string;
  canApply: boolean;
  categories: readonly CategoryChoice[];
}) {
  return (
    <TableBox label="The report, row by row">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>The report, row by row</caption>
        <thead>
          <tr>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              Line
            </th>
            <th scope="col" className={TABLE.th}>
              You gave
            </th>
            <th scope="col" className={TABLE.th}>
              Outcome
            </th>
            <th scope="col" className={TABLE.th}>
              Our product
            </th>
            <th scope="col" className={TABLE.th}>
              Problems
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <ReportLine
              key={row.line}
              row={row}
              orgId={orgId}
              canApply={canApply}
              categories={categories}
            />
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

/** One call to Seller Hub's route; the error code, or the results. */
async function send(
  orgId: string,
  file: ParsedFile,
  dryRun: boolean,
): Promise<{ results: UploadResult[] } | { error: string }> {
  try {
    const res = await fetch('/api/listings/upload', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orgId, dryRun, rows: sendable(file) }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      results?: UploadResult[];
      error?: string;
    };
    if (!res.ok || !body.results) return { error: body.error ?? 'failed' };
    return { results: body.results };
  } catch {
    return { error: 'failed' };
  }
}

export function Uploader({
  orgId,
  canApply,
  categories,
}: {
  orgId: string;
  /** Owners apply a file and propose products (Q4). */
  canApply: boolean;
  /** The catalogue's categories, for a proposal's best guess. */
  categories: readonly CategoryChoice[];
}) {
  const [name, setName] = useState<string | null>(null);
  const [file, setFile] = useState<ParsedFile | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(false);

  const csvUrl = useMemo(
    () =>
      report ? URL.createObjectURL(new Blob([reportCsv(report)], { type: 'text/csv' })) : null,
    [report],
  );
  useEffect(() => () => (csvUrl ? URL.revokeObjectURL(csvUrl) : undefined), [csvUrl]);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0];
    setReport(null);
    setError(null);
    setPhase('idle');
    if (!picked) {
      setName(null);
      setFile(null);
      return;
    }
    setName(picked.name);
    const parsed = readUpload(await picked.text());
    setFile(parsed);
    // Rows with their own problems are reported straight away; nothing needs the server yet.
    if (parsed.problems.length === 0 && sendable(parsed).length === 0) {
      setReport(buildReport(parsed, []));
      setPhase('checked');
    }
  }

  async function run(dryRun: boolean) {
    if (!file) return;
    setError(null);
    setPhase(dryRun ? 'checking' : 'applying');
    const answer = await send(orgId, file, dryRun);
    if ('error' in answer) {
      setError(answer.error);
      setPhase(report ? 'checked' : 'idle');
      return;
    }
    setReport(buildReport(file, answer.results));
    setPhase(dryRun ? 'checked' : 'applied');
  }

  const rows = report ? report.rows.filter((r) => !onlyProblems || r.problems.length > 0) : [];
  const busy = phase === 'checking' || phase === 'applying';
  const applied = phase === 'applied';
  const c = report?.counts;
  const proposable = report ? report.rows.filter((r) => proposalDraft(r) !== null).length : 0;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-col gap-3">
        <label className={FIELD}>
          <span>Your filled-in template</span>
          <input
            type="file"
            accept=".csv,.tsv,.txt,text/csv,text/plain"
            onChange={(e) => void choose(e)}
            className={HUB_FILE_CONTROL}
          />
          <small className={HINT}>
            CSV, or tab-separated as pasted from a spreadsheet. At most 500 rows.
          </small>
        </label>
        {file && file.problems.length === 0 ? (
          <p className={HINT} role="status">
            {name}: {plural(file.rows.length, 'row')}
            {file.attributeColumns.length > 0
              ? `, choosing by ${file.attributeColumns.join(', ')}`
              : ''}
            .
          </p>
        ) : null}
        {file?.problems.map((p) => (
          <Alert key={p.code} tone="danger">
            <strong>This file cannot be read.</strong> {p.message}
          </Alert>
        ))}
        {error ? (
          <Alert tone="danger">
            <strong>Not done.</strong> {errorText(error)}
          </Alert>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className={hubCta('outline')}
            disabled={!file || file.problems.length > 0 || sendable(file).length === 0 || busy}
            onClick={() => void run(true)}
            aria-busy={phase === 'checking' || undefined}
          >
            {phase === 'checking' ? 'Checking…' : 'Check the file'}
          </button>
          {canApply ? (
            <button
              type="button"
              className={hubCta('brand')}
              disabled={!report || phase !== 'checked' || !hasChanges(report) || busy}
              onClick={() => void run(false)}
              aria-busy={phase === 'applying' || undefined}
            >
              {phase === 'applying'
                ? 'Listing…'
                : `Apply ${c ? plural(c.create + c.update, 'row') : 'the rows'}`}
            </button>
          ) : (
            <span className={HINT}>Only owners apply a file.</span>
          )}
        </div>
      </div>

      {report && c ? (
        <section
          aria-labelledby="report-title"
          aria-live="polite"
          className="flex min-w-0 flex-col gap-4 border-t border-border pt-6"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 id="report-title" className={SECTION_TITLE}>
              {applied ? 'What happened' : 'What would happen'}
            </h2>
            <div className="flex flex-wrap items-center gap-3">
              <label className={CHECK}>
                <input
                  type="checkbox"
                  checked={onlyProblems}
                  onChange={(e) => setOnlyProblems(e.target.checked)}
                  className={CHECK_BOX}
                />
                <span>Only rows with problems</span>
              </label>
              {csvUrl ? (
                <a className={hubCta('outline', 'sm')} href={csvUrl} download="upload-report.csv">
                  Download the report
                </a>
              ) : null}
            </div>
          </div>
          <Counts counts={c} applied={applied} />
          {proposable > 0 ? (
            <Muted>
              {proposable === 1
                ? 'One row found no product.'
                : `${count(proposable)} rows found no product.`}{' '}
              {canApply
                ? 'Check the spelling first; if our catalogue lacks the product, propose it from its row: our catalogue team adds it, and you list it once it is published.'
                : 'If our catalogue lacks the product, an owner can propose it from its row.'}{' '}
              <Link href="/listings/proposals" className={TEXT_LINK}>
                See your product proposals.
              </Link>
            </Muted>
          ) : null}
          {rows.length === 0 ? (
            <Muted>No row has a problem.</Muted>
          ) : (
            <ReportTable rows={rows} orgId={orgId} canApply={canApply} categories={categories} />
          )}
        </section>
      ) : null}
    </div>
  );
}
