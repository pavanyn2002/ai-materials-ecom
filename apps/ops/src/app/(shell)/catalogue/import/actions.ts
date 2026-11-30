'use server';
// Loading an anchor seller's range (catalogue.md §4, D16; ops-projects-catalogue.md, FS-05): the
// file is read (JSON, at most 2 MB, 1 to 200 products), `catalogue:manage` checked, and core-api
// asked to check it only or to import it (upserts by slug as drafts, one result per row). The
// results come back to the form; nothing is published.
import { MAX_FILE_BYTES, readRange, type ImportResult } from '../../../../lib/range-import';
import { errorCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

export type ImportState =
  { kind: 'refused'; error: string } | { kind: 'done'; dryRun: boolean; results: ImportResult[] };

export async function importRange(_prev: ImportState | null, form: FormData): Promise<ImportState> {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) return { kind: 'refused', error: 'catalogue_forbidden' };
  const file = form.get('file');
  if (!(file instanceof File) || file.size < 1 || file.size > MAX_FILE_BYTES) {
    return { kind: 'refused', error: 'range_file' };
  }
  const read = readRange(await file.text());
  if (!read.ok) return { kind: 'refused', error: read.error };
  const dryRun = form.get('mode') !== 'import';
  const { data, error } = await coreApi(staff.token).POST('/admin/catalogue/import', {
    body: { dryRun, products: read.products },
  });
  if (!data) return { kind: 'refused', error: errorCode(error) };
  return { kind: 'done', dryRun, results: data.results };
}
