// A document template's printed sample (adaptability.md §6.4; config-console-screens.md), on a
// page of its own: the editor posts the draft here, Ops' server asks core-api's preview as the
// staff member (customise:read) and answers the HTML core-api printed. core-api answers HTML only
// when the template is on its allow-list (no scripts, frames, forms, links or event attributes;
// sanitised CSS), so the sample is never a draft's markup as typed. This answer also asks for a
// sandboxed page with no scripts; where Ops' proxy puts its own policy on every answer instead,
// that one runs no script without the request's nonce, so either way nothing in it runs.
import { NextResponse, type NextRequest } from 'next/server';
import { DOCUMENT_KIND, MAX_TEMPLATE_CHARS } from '../../../../../../lib/config-console';
import { errorCode } from '../../../../../../lib/messages';
import { fromOps } from '../../../../../../lib/same-origin';
import { can, coreApi, staffOrNull } from '../../../../../../lib/server';

/** The sample's own policy: its inline styles and embedded images, nothing else. */
const SAMPLE_CSP =
  "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'self'; form-action 'none'; base-uri 'none'";

const words = (text: string, status: number) =>
  new NextResponse(text, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ kind: string }> },
) {
  if (!fromOps(request)) return words('Open the sample from the template editor.', 403);
  const staff = await staffOrNull();
  if (!staff) return words('Sign in to Ops first.', 401);
  if (!can(staff, 'customise:read')) return words('Your role cannot read templates.', 403);
  const { kind } = await params;
  const form = await request.formData().catch(() => null);
  const html = form?.get('html');
  if (!DOCUMENT_KIND.test(kind) || typeof html !== 'string' || html.trim() === '') {
    return words('Nothing to print: write the template first.', 422);
  }
  if (html.length > MAX_TEMPLATE_CHARS) return words('The template is too long.', 422);
  const { data, error } = await coreApi(staff.token).POST('/admin/customise/documents/preview', {
    body: { documentKind: kind, html, sample: 0 },
  });
  if (!data) return words(`The sample could not be printed (${errorCode(error)}).`, 502);
  if (data.html === null) {
    return words(
      'The template is off the allowed HTML, so no sample is printed. Check it in the editor to see why.',
      422,
    );
  }
  return new NextResponse(data.html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': SAMPLE_CSP,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
    },
  });
}
