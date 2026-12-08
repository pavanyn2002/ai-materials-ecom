// A trade statement's PDF (docs/design/trade-extras.md E2): Media signs a short-lived link after
// its own check (the file is the business's); the browser goes there. While the PDF renders, the
// statement page says so and reads it again until its link is there; a file refused, gone or
// failed to render comes back as an error.
import { NextResponse, type NextRequest } from 'next/server';
import { signInPath } from '../../../../../../lib/account/paths';
import { coreApi, sessionToken } from '../../../../../../lib/account/session';
import {
  statementMediaId,
  statementMonth,
  statementPath,
  statementPdf,
} from '../../../../../../lib/account/trade-extras';
import { ownUrl } from '../../../../../../lib/own-url';

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const page = statementPath(statementMonth(query.get('month')), query.get('org'));
  const back = (param: 'pdf' | 'error', value: string) =>
    NextResponse.redirect(ownUrl(`${page}&${new URLSearchParams({ [param]: value }).toString()}`));
  const token = await sessionToken();
  if (!token) return NextResponse.redirect(ownUrl(signInPath(page)));
  const media = statementMediaId(query.get('media'));
  if (!media) return NextResponse.redirect(ownUrl(page));
  const pdf = statementPdf(
    await coreApi(token).GET('/v1/media/{mediaId}', { params: { path: { mediaId: media } } }),
  );
  if (pdf.kind === 'ready') return NextResponse.redirect(pdf.url);
  return pdf.kind === 'pending' ? back('pdf', media) : back('error', pdf.error);
}
