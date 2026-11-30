// The counter's GST month on the GST page (seller-pos.md §4.3): your own supplies over the counter,
// in your own series, apart from the invoices we issue in your name on the marketplace. Owners only,
// as the page; each section downloads as CSV for your accountant. In the app's look (TF-UI-40):
// a panel of its own (a `data-ds` root), so it sits on the GST page whatever that page's look.
import 'server-only';
import { Alert, Muted, Panel, Surface, hubCta } from '../ds';
import { rupees } from '../../lib/format';
import { POS_GST_SECTION_NAMES, POS_GST_SECTIONS } from '../../lib/pos-report';
import { coreApi } from '../../lib/session';

export async function PosGst({
  token,
  orgId,
  month,
}: {
  token: string;
  orgId: string;
  month: string;
}) {
  const { data: g } = await coreApi(token).GET('/v1/orgs/{orgId}/pos/gst-report', {
    params: { path: { orgId }, query: { month } },
  });
  if (!g) {
    return (
      <Surface>
        <Muted>Your counter’s GST rows are unavailable for a moment.</Muted>
      </Surface>
    );
  }
  const counts = {
    b2b: g.b2b.length,
    b2cs: g.b2cs.length,
    cdnr: g.creditNotes.length,
    hsn: g.hsn.length,
    docs: g.documents.length,
  };
  if (Object.values(counts).every((n) => n === 0)) return null;
  const tax = BigInt(g.cgstPaise) + BigInt(g.sgstPaise);
  return (
    <Panel
      id="pos-gst"
      title="Counter sales"
      lede={
        `Bills from your counter tablets, in your own series: ${rupees(g.taxablePaise)} taxable, ` +
        `net of credit notes, and ${rupees(tax)} CGST and SGST (the shop is the place of ` +
        'supply). These are your own supplies: no TCS and no commission on them.'
      }
    >
      <ul className="flex flex-col divide-y divide-border">
        {POS_GST_SECTIONS.map((s) => (
          <li
            key={s}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm text-ink"
          >
            <span className="min-w-0">
              {POS_GST_SECTION_NAMES[s]}: {counts[s]} row{counts[s] === 1 ? '' : 's'}
            </span>
            <a
              href={`/gst/counter.csv?month=${month}&section=${s}`}
              className={hubCta('outline', 'sm')}
              download
            >
              Download (CSV)
            </a>
          </li>
        ))}
      </ul>
      {g.documents.some((d) => d.missing > 0) ? (
        <Alert tone="danger">
          Some numbers are not synced yet: bring every tablet online before you file.
        </Alert>
      ) : null}
    </Panel>
  );
}
