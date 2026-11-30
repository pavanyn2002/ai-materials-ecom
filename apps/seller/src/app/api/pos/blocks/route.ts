// A new block of the seller's bill numbers for this tablet (seller-pos.md §3, U8), drawn while it
// has a signal. Seller Hub's own origin and JSON only (S7); the tablet's business must still be
// the active one.
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { crossSiteRefusal } from '../../../../lib/same-origin';
import { apiSeller, coreApi } from '../../../../lib/session';

const Body = z.object({
  orgId: z.string().max(40),
  deviceId: z.string().regex(/^pdv_[0-9A-HJKMNP-TV-Z]{26}$/),
});

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(request: NextRequest) {
  const refused = crossSiteRefusal(request);
  if (refused) return refused;
  const who = await apiSeller();
  if ('response' in who) return who.response;
  const { seller } = who;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: 'form' }, 422);
  if (parsed.data.orgId !== seller.org.id) return json({ error: 'ORG_CHANGED' }, 409);
  const { data, error, response } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/pos/devices/{deviceId}/blocks',
    { params: { path: { orgId: seller.org.id, deviceId: parsed.data.deviceId } } },
  );
  if (!data) {
    const code = (error as { error?: { code?: string } } | undefined)?.error?.code ?? 'failed';
    return json({ error: code }, response.status);
  }
  return json(data, 201);
}
