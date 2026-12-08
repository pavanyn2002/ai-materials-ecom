// A language's pack as a download (adaptability.md §9, R3-35): `format=csv`, a spreadsheet of every
// key of this release with its English beside it and the translation in force (blank where there
// is none), for a translator to fill and import; `format=json`, the pack in force (or an empty one
// to fill). Ops' server reads the pack with the staff session; the token never reaches the browser.
import { I18N_MANIFEST } from '@platform/contracts/i18n-manifest';
import { isLanguageCode, languagesFrom } from '@platform/contracts/locales';
import { NextResponse, type NextRequest } from 'next/server';
import {
  LANGUAGES_KEY,
  packCsv,
  packFileName,
  packJson,
  type PackBody,
} from '../../../../../lib/languages';
import { errorCode } from '../../../../../lib/messages';
import { can, coreApi, staffOrNull } from '../../../../../lib/server';
import { ownUrl } from '../../../../../lib/own-url';

const NO_STORE = { 'cache-control': 'no-store' };

/** The list's own name for the language, when the viewer reads settings; else its known one. */
async function endonymOf(token: string, code: string): Promise<string | undefined> {
  try {
    const { data } = await coreApi(token).GET('/admin/settings', {
      params: { query: { q: LANGUAGES_KEY } },
    });
    const value = data?.settings
      .find((s) => s.key === LANGUAGES_KEY)
      ?.scopes.find((s) => s.scope === 'default')?.value;
    return languagesFrom(value).find((e) => e.code === code)?.endonym;
  } catch {
    return undefined;
  }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const staff = await staffOrNull();
  if (!staff) return NextResponse.redirect(ownUrl('/login'));
  if (!can(staff, 'customise:read')) {
    return new NextResponse('Your role cannot read translation packs.', {
      status: 403,
      headers: NO_STORE,
    });
  }
  const { code } = await params;
  if (!isLanguageCode(code) || code === 'en') {
    return new NextResponse('Not a language with a pack.', { status: 404, headers: NO_STORE });
  }
  const format = request.nextUrl.searchParams.get('format') === 'json' ? 'json' : 'csv';
  const back = (error: string) =>
    NextResponse.redirect(ownUrl(`/settings/languages/${code}?error=${error}`));
  let pack: PackBody | null;
  try {
    const listed = await coreApi(staff.token).GET('/admin/customise/items', {
      params: { query: { kind: 'translation_pack' } },
    });
    if (!listed.data) return back(errorCode(listed.error));
    const item = listed.data.items.find((i) => i.key === code && i.status === 'active');
    pack = item ? (item.body as PackBody) : null;
  } catch {
    return back('customise_unavailable');
  }
  const base = { code, endonym: await endonymOf(staff.token, code) };
  const body =
    format === 'csv'
      ? // The byte-order mark makes spreadsheets read the file as UTF-8 (every script).
        `${String.fromCharCode(0xfeff)}${packCsv(I18N_MANIFEST, pack)}`
      : packJson(base, pack);
  return new NextResponse(body, {
    headers: {
      ...NO_STORE,
      'content-type':
        format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
      // The code is a known language's and the day is digits, so the name is safe in the header.
      'content-disposition': `attachment; filename="${packFileName(code, format, new Date())}"`,
    },
  });
}
