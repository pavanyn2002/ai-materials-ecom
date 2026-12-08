// A configuration package as a download (adaptability.md §10.1; FG-11): the kinds ticked on the
// packages page, read by core-api as the staff member (`customise:read`; settings also
// `config:read`, core-api's check) and audited there; the file's text exactly as core-api wrote it,
// so its SHA-256 is the one core-api recorded. The token never reaches the browser.
import { NextResponse, type NextRequest } from 'next/server';
import {
  exportQuery,
  fileNameOf,
  PACKAGES,
  packageError,
} from '../../../../../lib/config-packages';
import { can, coreApi, staffOrNull } from '../../../../../lib/server';
import { ownUrl } from '../../../../../lib/own-url';

const NO_STORE = { 'cache-control': 'no-store' };

export async function GET(request: NextRequest) {
  const staff = await staffOrNull();
  if (!staff) return NextResponse.redirect(ownUrl('/login'));
  if (!can(staff, 'customise:read')) {
    return new NextResponse('Your role cannot export configuration.', {
      status: 403,
      headers: NO_STORE,
    });
  }
  const back = (error: string) => NextResponse.redirect(ownUrl(`${PACKAGES}?error=${error}`));
  const query = exportQuery(request.nextUrl.searchParams);
  if (!query) return back('cpk_kinds');
  let file: { fileName: string; content: string };
  try {
    const { data, error } = await coreApi(staff.token).GET('/admin/customise/packages/export', {
      params: { query },
    });
    if (!data) return back(packageError(error));
    file = data;
  } catch {
    return back('settings_unavailable');
  }
  return new NextResponse(file.content, {
    headers: {
      ...NO_STORE,
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff',
      // A plain name core-api gave, else a dated one: safe in the header either way.
      'content-disposition': `attachment; filename="${fileNameOf(file.fileName, new Date())}"`,
    },
  });
}
