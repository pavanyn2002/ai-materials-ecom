'use client';
// The seller's own UPI QR for the exact amount (seller-pos.md §4.1, D26): drawn on the tablet,
// so it works with no signal; the customer's app pays the seller's VPA directly.
// In the app's look (TF-UI-40): centred, at most 16 rem, black on white whatever the theme.
import { create } from 'qrcode';
import { useMemo } from 'react';

/** The dark modules of `text` as one SVG path (as web's bank-transfer QR). */
function qrPath(text: string): { size: number; d: string } {
  const { modules } = create(text, { errorCorrectionLevel: 'M' });
  const runs: string[] = [];
  for (let row = 0; row < modules.size; row += 1) {
    let col = 0;
    while (col < modules.size) {
      if (!modules.get(row, col)) {
        col += 1;
        continue;
      }
      const start = col;
      while (col < modules.size && modules.get(row, col)) col += 1;
      runs.push(`M${start} ${row}h${col - start}v1h-${col - start}z`);
    }
  }
  return { size: modules.size, d: runs.join('') };
}

export function UpiQr({ link, label }: { link: string; label: string }) {
  const { size, d } = useMemo(() => qrPath(link), [link]);
  return (
    <svg
      className="mx-auto h-auto w-full max-w-64"
      viewBox={`-4 -4 ${size + 8} ${size + 8}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <rect x={-4} y={-4} width={size + 8} height={size + 8} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
