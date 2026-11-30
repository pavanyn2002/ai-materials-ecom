// A shopper's click on a sponsored result (docs/design/sponsored-placement.md §5): the click goes
// on to core-api after the answer, which never waits for it, and the shopper to the product's
// page, named by the token's slug alone, so this route sends nobody anywhere else.
import { NextResponse } from 'next/server';
import { reportAdClick } from '../../../../lib/storefront/report';
import { clickTarget, MAX_TOKEN_LENGTH } from '../../../../lib/storefront/sponsored';

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get('t');
  if (token && token.length <= MAX_TOKEN_LENGTH) await reportAdClick(token);
  return NextResponse.redirect(new URL(clickTarget(token), request.url), 303);
}
