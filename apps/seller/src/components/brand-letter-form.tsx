'use client';
// Uploading a brand's letter (docs/design/buyer-extras.md DL8; FG-13): the file goes to Seller
// Hub's upload route as soon as it is picked and comes back as a media id; the form then carries
// the brand, the role, the states and the letter's days with that id. Sits inside a `data-ds` root
// (the page's surface).
import { useState } from 'react';
import { uploadLetter } from '../app/(hub)/brands/letters/actions';
import { errorText } from '../lib/messages';
import { PhotoRefused, uploadPhoto } from '../lib/photo-upload';
import { FIELD, FIELD_ROW, FORM, HINT, HUB_CONTROL, HUB_FILE_CONTROL, hubCta } from './ds';

export function BrandLetterForm() {
  const [fileId, setFileId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function onFile(file: File | undefined) {
    setFileId(null);
    setProblem(null);
    if (!file) return;
    setUploading(true);
    try {
      setFileId(await uploadPhoto(file, fetch, 'letter'));
    } catch (error) {
      setProblem(errorText(error instanceof PhotoRefused ? error.code : 'upload_failed') ?? null);
    } finally {
      setUploading(false);
    }
  }

  return (
    <form action={uploadLetter} className={FORM}>
      {fileId ? <input type="hidden" name="fileId" value={fileId} /> : null}
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>Brand, as its products name it</span>
          <input name="brand" required minLength={2} maxLength={80} className={HUB_CONTROL} />
        </label>
        <label className={FIELD}>
          <span>The letter makes you</span>
          <select name="role" required defaultValue="dealer" className={HUB_CONTROL}>
            <option value="distributor">The brand’s distributor</option>
            <option value="dealer">The brand’s dealer</option>
          </select>
        </label>
      </div>
      <label className={FIELD}>
        <span>States it covers (letters or GST codes)</span>
        <input name="states" required placeholder="KA, TN" className={HUB_CONTROL} />
      </label>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>Issued on</span>
          <input name="issuedOn" type="date" required className={HUB_CONTROL} />
        </label>
        <label className={FIELD}>
          <span>In force until</span>
          <input name="validUntil" type="date" required className={HUB_CONTROL} />
        </label>
      </div>
      <label className={FIELD}>
        <span>The letter (PDF or photo, up to 10 MB)</span>
        <input
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          className={HUB_FILE_CONTROL}
          onChange={(e) => void onFile(e.target.files?.[0])}
        />
      </label>
      {problem ? <p className={HINT}>{problem}</p> : null}
      <p className={HINT}>
        Ops check the letter against the brand before your listings show it. Only for a brand that
        is not on the platform itself.
      </p>
      <div>
        <button type="submit" className={hubCta('brand')} disabled={!fileId || uploading}>
          {uploading ? 'Uploading…' : 'Upload the letter'}
        </button>
      </div>
    </form>
  );
}
