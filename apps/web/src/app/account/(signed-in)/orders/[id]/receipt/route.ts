// A payment receipt's PDF (docs/design/buyer-extras.md DL6; FG-13): Media signs a short-lived
// link after its own check (the file is the buyer's own); the browser goes there. While the PDF
// renders, the order's page says so and reads it again; a file refused, gone or failed to render
// comes back as an error.
import { NextResponse, type NextRequest } from 'next/server';
import { receiptPdf } from '../../../../../../lib/account/buyer-extras';
import { signInPath } from '../../../../../../lib/account/paths';
import { CHECKOUT_ID } from '../../../../../../lib/account/orders';
import { coreApi, sessionToken } from '../../../../../../lib/account/session';
import { statementMediaId } from '../../../../../../lib/account/trade-extras';
import { ownUrl } from '../../../../../../lib/own-url';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!CHECKOUT_ID.test(id)) return NextResponse.redirect(ownUrl('/account/orders'));
  const page = `/account/orders/${id}`;
  const back = (param: 'receipt' | 'error', value: string) =>
    NextResponse.redirect(
      ownUrl(`${page}?${new URLSearchParams({ [param]: value }).toString()}#receipt`),
    );
  const token = await sessionToken();
  if (!token) return NextResponse.redirect(ownUrl(signInPath(page)));
  const media = statementMediaId(request.nextUrl.searchParams.get('media'));
  if (!media) return NextResponse.redirect(ownUrl(page));
  const pdf = receiptPdf(
    await coreApi(token).GET('/v1/media/{mediaId}', { params: { path: { mediaId: media } } }),
  );
  if (pdf.kind === 'ready') return NextResponse.redirect(pdf.url);
  return pdf.kind === 'pending' ? back('receipt', media) : back('error', pdf.error);
}
