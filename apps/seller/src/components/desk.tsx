// Small parts of Seller Hub's order desk in the app's look (TF-UI-40), shared by the orders,
// returns, warranty claims and payouts pages: a list of short lines, and the photos a buyer sent.
// They hold no words of their own; the photos are a `data-ds` root, the list classes go inside one.
// A record's state badge and a table cell's lines are the blocks module's (ds.tsx).

/** Short lines one under the other in a white box (payouts, invoices). */
// i18n-ignore: class names
export const LINES =
  'divide-border rounded-container border-border bg-surface flex flex-col divide-y border text-sm';

/** One line of `LINES`. */
// i18n-ignore: class names
export const LINE = 'text-ink px-4 py-3 break-words';

/** Photos someone sent with a return, a claim or a warranty claim. */
export function PhotoStrip({
  label,
  photos,
  alt,
}: {
  label: string;
  photos: readonly { id: string; url: string }[];
  alt: (index: number) => string;
}) {
  return (
    <ul data-ds aria-label={label} className="flex flex-wrap gap-2">
      {photos.map((p, i) => (
        <li key={p.id}>
          {/* Signed, short-lived links from Media; shown only to the record's seller. */}
          <img
            src={p.url}
            alt={alt(i)}
            width={160}
            height={120}
            className="h-30 w-40 rounded-xl border border-border object-cover"
          />
        </li>
      ))}
    </ul>
  );
}
