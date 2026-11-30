// What an e-invoice prints (docs/design/adaptability.md §4.4): its IRN, the IRP's acknowledgement
// number and date, and the IRP's signed QR code as an image, in the invoice kinds' locked
// `statutory.irn_qr` block (§6.4, `@platform/templating/documents`). The image is a `data:` URL,
// so the PDF renderer (network off) needs nothing remote.
import QRCode from 'qrcode';

const IST_OFFSET_MS = 330 * 60_000;

/** An instant as the invoice prints it: IST `YYYY-MM-DD HH:MM`. */
export const istTime = (at: Date): string =>
  new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ');

/**
 * The signed QR code as a PNG `data:` URL; error correction M, as the IRP's own print does. The
 * signed code is about a thousand characters (a QR code of some 120 modules a side): each module
 * is four whole pixels, with the standard's four-module quiet zone, and it prints at 40 mm
 * (`QR_PRINT_PX` in `@platform/templating/documents`), so a phone reads it off paper.
 */
export function qrImage(signedQr: string): Promise<string> {
  return QRCode.toDataURL(signedQr, { errorCorrectionLevel: 'M', margin: 4, scale: 4 });
}
