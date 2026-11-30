'use client';
// A stock summary import (docs/design/seller-api.md §6.4, K5): upload Tally's file for one pickup
// address, see what each row would change, then apply it once. The results replace the preview.
// In the app's look (TF-UI-40): the form in a white surface, the preview in a table's box.
import { useActionState, useState, type FormEvent } from 'react';
import {
  CELL_MAIN,
  CELL_SUB,
  CHECK,
  CHECK_BOX,
  FIELD,
  FIELD_ROW,
  FORM,
  HUB_CONTROL,
  HUB_FILE_CONTROL,
  StateBadge,
  Surface,
  TABLE,
  TableBox,
  cn,
  hubCta,
} from '../../../../components/ds';
import {
  decodeTallyFile,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_CHARS,
  tallyFormatOf,
} from '../../../../lib/integrations';
import { Refused } from '../api-keys/key-forms';
import { applyImport } from './actions';
import { NO_IMPORT, type ImportState, type TallyImportView } from './import-state';

const OUTCOMES: Record<string, { label: string; tone: string }> = {
  update: { label: 'Will change', tone: 'waiting' },
  unchanged: { label: 'Same already', tone: 'muted' },
  unmatched: { label: 'No offer with this SKU', tone: 'muted' },
  invalid: { label: 'Cannot read', tone: 'problem' },
  duplicate: { label: 'In the file twice', tone: 'problem' },
  updated: { label: 'Changed', tone: 'done' },
  // offers.md §3.1: the summary was taken before the offer's latest stock change.
  stale_ignored: { label: 'Older than your stock', tone: 'muted' },
  failed: { label: 'Refused', tone: 'problem' },
};

/** A figure's cell: on one line, its digits aligned. */
// i18n-ignore: class names
const FIGURE_CELL = cn(TABLE.td, 'whitespace-nowrap tabular-nums');

const rupees = (paise: string | null) =>
  paise === null
    ? '—'
    : `₹${(Number(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

function Preview({ state }: { state: ImportState }) {
  const preview = state.preview;
  if (!preview) return null;
  const results = new Map((preview.results ?? []).map((r) => [r.line, r]));
  const changes = preview.rows.filter((r) => r.outcome === 'update').length;
  return (
    <TableBox label="The import's preview">
      <table className={TABLE.table}>
        <caption className="px-4 py-3 text-left text-sm font-semibold text-ink">
          {preview.status === 'applied'
            ? `Applied: ${[...results.values()].filter((r) => r.outcome === 'updated').length} offers changed`
            : `${changes} of ${preview.rows.length} rows would change your offers`}
        </caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Tally item
            </th>
            <th scope="col" className={TABLE.th}>
              On hand
            </th>
            <th scope="col" className={TABLE.th}>
              Price before GST
            </th>
            <th scope="col" className={TABLE.th}>
              Outcome
            </th>
          </tr>
        </thead>
        <tbody>
          {preview.rows.map((row) => {
            const result = results.get(row.line);
            const outcome = OUTCOMES[result?.outcome ?? row.outcome] ?? {
              label: row.outcome,
              tone: 'muted',
            };
            return (
              <tr key={row.line}>
                <td className={TABLE.td}>
                  <span className={CELL_MAIN}>{row.name}</span>
                  <span className={CELL_SUB}>Line {row.line}</span>
                </td>
                <td className={FIGURE_CELL}>
                  {row.newOnHand === null
                    ? '—'
                    : `${row.currentOnHand ?? 'not counted'} → ${row.newOnHand}`}
                </td>
                <td className={FIGURE_CELL}>
                  {row.newPricePaise === null
                    ? rupees(row.currentPricePaise)
                    : `${rupees(row.currentPricePaise)} → ${rupees(row.newPricePaise)}`}
                </td>
                <td className={TABLE.td}>
                  <StateBadge tone={outcome.tone}>{outcome.label}</StateBadge>
                  {(result?.message ?? row.problem) ? (
                    <span className={cn(CELL_SUB, 'min-w-48')}>
                      {result?.message ?? row.problem}
                    </span>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableBox>
  );
}

/** One preview and its apply: keyed by the preview, so a new file starts afresh. */
function ApplyImport({ preview }: { preview: TallyImportView }) {
  const [applied, apply, applying] = useActionState(applyImport, NO_IMPORT);
  const shown = applied.preview ?? preview;
  // offers.md §3.1: matching rows are applied too, confirming the counts as of the summary.
  const changes = preview.rows.some((r) => r.outcome === 'update');
  const confirms = preview.rows.some((r) => r.outcome === 'unchanged');
  const canApply = preview.status === 'previewed' && !applied.preview && (changes || confirms);
  return (
    <>
      <Preview state={{ error: null, preview: shown }} />
      {canApply ? (
        <form action={apply} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="importId" value={preview.id} />
          <button
            type="submit"
            className={hubCta('brand')}
            disabled={applying}
            aria-busy={applying || undefined}
          >
            {applying ? 'Applying…' : changes ? 'Apply these changes' : 'Confirm these counts'}
          </button>
        </form>
      ) : null}
      <Refused code={applied.error} />
    </>
  );
}

export function ImportForm({
  orgId,
  locations,
}: {
  orgId: string;
  locations: { id: string; name: string; code: string }[];
}) {
  const [previewed, setPreviewed] = useState<ImportState>(NO_IMPORT);
  const [previewing, setPreviewing] = useState(false);
  const refuse = (error: string) => setPreviewed({ error, preview: null });

  // The file is read here (Tally writes UTF-16) and its text sent as JSON to Seller Hub's own
  // route, whose size limit is its own (§6.4).
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) return refuse('file_missing');
    if (file.size > MAX_IMPORT_BYTES) return refuse('FILE_INVALID');
    setPreviewing(true);
    try {
      const content = decodeTallyFile(new Uint8Array(await file.arrayBuffer()));
      if (content.length > MAX_IMPORT_CHARS) return refuse('FILE_INVALID');
      const res = await fetch('/api/integrations/tally/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          orgId,
          locationId: String(form.get('locationId') ?? ''),
          format: tallyFormatOf(file.name, content),
          content,
          applyPrices: form.get('applyPrices') === 'on',
        }),
      });
      const body = (await res.json().catch(() => null)) as
        (TallyImportView & { error?: undefined }) | { error?: string } | null;
      if (res.ok && body && 'id' in body) setPreviewed({ error: null, preview: body });
      else refuse(body?.error ?? 'failed');
    } catch {
      refuse('failed');
    } finally {
      setPreviewing(false);
    }
  }

  return (
    <>
      <Surface>
        <form onSubmit={handleSubmit} className={FORM}>
          <div className={FIELD_ROW}>
            <label className={FIELD}>
              <span>Pickup address</span>
              <select name="locationId" required className={HUB_CONTROL}>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.code})
                  </option>
                ))}
              </select>
            </label>
            <label className={FIELD}>
              <span>Stock summary file</span>
              <input
                name="file"
                type="file"
                accept=".xml,.csv,.txt"
                required
                className={HUB_FILE_CONTROL}
              />
            </label>
          </div>
          <label className={CHECK}>
            <input type="checkbox" name="applyPrices" className={CHECK_BOX} />
            <span>Also set prices from the file’s rate (before GST)</span>
          </label>
          <Refused code={previewed.error} />
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className={hubCta('outline')}
              disabled={previewing}
              aria-busy={previewing || undefined}
            >
              {previewing ? 'Reading…' : 'Preview the import'}
            </button>
          </div>
        </form>
      </Surface>
      {previewed.preview ? (
        <ApplyImport key={previewed.preview.id} preview={previewed.preview} />
      ) : null}
    </>
  );
}
