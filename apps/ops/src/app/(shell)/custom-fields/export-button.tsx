'use client';
// The list's CSV export (adaptability.md §6.1): the rows the page shows, with each exportable field
// (ops-operations.md §4.5's CSV: formulas defused, numbers kept as numbers), built in the browser
// from what the page already holds.
// In the admin's look (TF-UI-40): the kit's button.
import { Button } from '../../../components/kit';
import { csvFileName, toCsv } from '../../../lib/csv';
import {
  customCsvColumns,
  type CustomFieldDef,
  type SearchRecord,
} from '../../../lib/custom-fields';

export function ExportCsv({
  title,
  fields,
  records,
}: {
  title: string;
  fields: CustomFieldDef[];
  records: SearchRecord[];
}) {
  const exportable = fields.some((f) => f.exportable);
  const download = () => {
    // The byte-order mark makes spreadsheets read the file as UTF-8 (₹, names).
    const url = URL.createObjectURL(
      new Blob([String.fromCharCode(0xfeff), toCsv(customCsvColumns(fields), records)], {
        type: 'text/csv;charset=utf-8',
      }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = csvFileName(title, new Date());
    link.click();
    setTimeout(() => URL.revokeObjectURL(url));
  };
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={download}
      disabled={records.length === 0 || !exportable}
      title={exportable ? undefined : 'No field of this record type is marked exportable.'}
    >
      Export as CSV
    </Button>
  );
}
