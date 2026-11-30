'use client';
// Attaching a test certificate to an order (docs/design/material-proof.md P1; TP-06): the file goes
// to Seller Hub's upload route as soon as it is picked and comes back as a media id; the form then
// carries the lines it covers, its kind, issuer, number, batch and date with that id. Sits inside a
// `data-ds` root (the page's surface).
import { useState } from 'react';
import { attachCertificate } from '../app/(hub)/certificate-actions';
import { CERTIFICATE_KINDS, KIND_TEXT } from '../lib/material-proof';
import { errorText } from '../lib/messages';
import { PhotoRefused, uploadPhoto } from '../lib/photo-upload';
import {
  CHECK,
  CHECK_BOX,
  FIELD,
  FIELDSET,
  FIELD_ROW,
  FORM,
  HINT,
  HUB_CONTROL,
  HUB_FILE_CONTROL,
  LEGEND,
  SUB_TITLE,
  hubCta,
} from './ds';

export function CertificateForm({
  orderId,
  project,
  lines,
  idempotencyKey,
}: {
  orderId: string;
  /** A project order's page (Seller Hub's `/orders/:id`), else a shop order's. */
  project: boolean;
  lines: readonly { lineNo: number; description: string; required: boolean }[];
  /** M4: the key from when the form was shown, so a double submit attaches once. */
  idempotencyKey: string;
}) {
  const [fileId, setFileId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function onFile(file: File | undefined) {
    setFileId(null);
    setProblem(null);
    if (!file) return;
    setUploading(true);
    try {
      setFileId(await uploadPhoto(file, fetch, 'certificate'));
    } catch (error) {
      setProblem(errorText(error instanceof PhotoRefused ? error.code : 'upload_failed') ?? null);
    } finally {
      setUploading(false);
    }
  }

  return (
    <form action={attachCertificate} className={FORM}>
      <h3 className={SUB_TITLE}>Attach a test certificate</h3>
      <input type="hidden" name="orderId" value={orderId} />
      {project ? <input type="hidden" name="project" value="1" /> : null}
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      {fileId ? <input type="hidden" name="fileId" value={fileId} /> : null}
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>The lines it covers</legend>
        {lines.map((l) => (
          <label key={l.lineNo} className={CHECK}>
            <input
              type="checkbox"
              name="lineNos"
              value={l.lineNo}
              defaultChecked={lines.length === 1}
              className={CHECK_BOX}
            />
            <span>
              {l.description}
              {l.required ? ' (needs one before it leaves)' : ''}
            </span>
          </label>
        ))}
      </fieldset>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>What it is</span>
          <select name="kind" className={HUB_CONTROL} defaultValue="mill_test">
            {CERTIFICATE_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_TEXT[k]}
              </option>
            ))}
          </select>
        </label>
        <label className={FIELD}>
          <span>Issued by (the maker or laboratory)</span>
          <input name="issuer" minLength={2} maxLength={120} required className={HUB_CONTROL} />
        </label>
      </div>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>Certificate number</span>
          <input name="number" maxLength={60} required className={HUB_CONTROL} />
        </label>
        <label className={FIELD}>
          <span>Batch, heat or lot (for cement, the week)</span>
          <input name="batch" maxLength={60} required className={HUB_CONTROL} />
        </label>
        <label className={FIELD}>
          <span>Issued on</span>
          <input name="issuedOn" type="date" className={HUB_CONTROL} />
        </label>
      </div>
      <label className={FIELD}>
        <span>The certificate (PDF or photo, up to 15 MB)</span>
        <input
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          className={HUB_FILE_CONTROL}
          onChange={(e) => void onFile(e.target.files?.[0])}
        />
      </label>
      {problem ? <p className={HINT}>{problem}</p> : null}
      <p className={HINT}>
        The buyer sees the file and checks the batch on the goods against it. It cannot be changed
        later; a wrong one is withdrawn before the buyer checks it.
      </p>
      <button type="submit" className={hubCta('brand')} disabled={!fileId || uploading}>
        {uploading ? 'Uploading…' : 'Attach the certificate'}
      </button>
    </form>
  );
}
