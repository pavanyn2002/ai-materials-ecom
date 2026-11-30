// A QR code as one SVG path, drawn on the server (bank-transfers.md §2: the UPI QR's payload). The
// modules come from `qrcode`; each row's dark runs become rectangles, so the page needs no script,
// no image request and no HTML injected from a library.
import { create } from 'qrcode';

export interface QrPath {
  /** Modules per side, without the quiet zone. */
  size: number;
  /** The dark modules, in module units from the top left. */
  d: string;
}

/** The QR code of `text` (error correction M, which a phone camera reads from a screen). */
export function qrPath(text: string): QrPath {
  const { modules } = create(text, { errorCorrectionLevel: 'M' });
  const { size } = modules;
  const runs: string[] = [];
  for (let row = 0; row < size; row += 1) {
    let col = 0;
    while (col < size) {
      if (!modules.get(row, col)) {
        col += 1;
        continue;
      }
      const start = col;
      while (col < size && modules.get(row, col)) col += 1;
      runs.push(`M${start} ${row}h${col - start}v1h-${col - start}z`);
    }
  }
  return { size, d: runs.join('') };
}
