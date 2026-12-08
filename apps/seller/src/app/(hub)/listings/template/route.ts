// The upload template for a category (seller-hub.md §4.1): a CSV with the header only, written from
// the category's schema as core-api gives it. A download, so a plain GET that changes nothing.
import { NextResponse, type NextRequest } from 'next/server';
import { CATEGORY_ID } from '../../../../lib/paths';
import { coreApi, sellerOrNull } from '../../../../lib/session';
import { templateCsv, templateFileName } from '../../../../lib/template';
import { ownUrl } from '../../../../lib/own-url';

export async function GET(request: NextRequest) {
  const seller = await sellerOrNull().catch(() => null);
  if (!seller) {
    return NextResponse.redirect(ownUrl('/sign-in?next=/listings/upload'));
  }
  const categoryId = request.nextUrl.searchParams.get('category') ?? '';
  if (!CATEGORY_ID.test(categoryId)) {
    return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
  }
  const { data, response } = await coreApi(seller.token).GET('/v1/orgs/{orgId}/listings/template', {
    params: { path: { orgId: seller.org.id }, query: { categoryId } },
  });
  if (!data) {
    return NextResponse.json(
      { error: response.status === 404 ? 'NOT_FOUND' : 'failed' },
      {
        status: response.status === 404 ? 404 : 502,
      },
    );
  }
  return new NextResponse(templateCsv(data), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${templateFileName(data)}"`,
      'cache-control': 'no-store',
    },
  });
}
