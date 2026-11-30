// A large BOQ sent in batches from the buyer's browser (docs/design/boq.md §4, B6; TD-02), and its
// file kept with it: the rows after those core-api already has, a batch at a time, so a dropped
// connection or a closed tab loses nothing that was sent and the upload resumes from the next row.
// Browser-safe and pure: the server action and fetch are passed in.
import type { BoqRowBody } from './boq-file';

/** What a batch's server action answers (actions.ts `BatchAnswer`). */
export type BatchAnswer =
  { ok: true; id: string; kept: number } | { ok: false; error: string; nextRowNo?: number };

export type SendBatch = (batch: {
  boqId: string;
  fromRowNo: number;
  rows: BoqRowBody[];
}) => Promise<BatchAnswer>;

export type Sent = { ok: true; kept: number } | { ok: false; error: string; kept: number };

/**
 * The rows from `kept` on, `batchRows` at a time. core-api's own count after each batch says where
 * the next starts; a batch it says skips rows starts again once from the row it names. A batch that
 * moves nothing stops the loop, so it never spins.
 */
export async function sendBatches(
  send: SendBatch,
  boqId: string,
  rows: readonly BoqRowBody[],
  kept: number,
  batchRows: number,
  onProgress: (kept: number) => void = () => undefined,
): Promise<Sent> {
  let at = kept;
  let realigned = false;
  while (at < rows.length) {
    const answer = await send({ boqId, fromRowNo: at + 1, rows: rows.slice(at, at + batchRows) });
    if (answer.ok && answer.kept > at) {
      at = answer.kept;
      onProgress(at);
      continue;
    }
    if (!answer.ok && answer.nextRowNo !== undefined && !realigned) {
      realigned = true;
      at = answer.nextRowNo - 1;
      continue;
    }
    return { ok: false, error: answer.ok ? 'GENERIC' : answer.error, kept: at };
  }
  return { ok: true, kept: at };
}

/** B6: the chosen file kept with the BOQ (Media's `boq_source`); null when it could not be. */
export async function uploadBoqFile(
  file: Blob,
  type: string,
  send: typeof fetch = fetch,
): Promise<string | null> {
  const res = await send('/api/uploads/boq-source', {
    method: 'POST',
    headers: { 'content-type': type },
    body: file,
  }).catch(() => undefined);
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => ({}))) as { id?: unknown };
  return typeof body.id === 'string' ? body.id : null;
}
