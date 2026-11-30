// The tablet's outbox sent to core-api (seller-pos.md §4.1, P3): up to 50 bills of this tablet,
// each recorded once by its number. Seller Hub's own origin and JSON only (S7); the bills' business
// must be the active one, so a bill never lands in another business. core-api checks every bill.
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { crossSiteRefusal } from '../../../../lib/same-origin';
import { apiSeller, coreApi } from '../../../../lib/session';

const Body = z.object({
  orgId: z.string().max(40),
  deviceId: z.string().regex(/^pdv_[0-9A-HJKMNP-TV-Z]{26}$/),
  bills: z.array(z.record(z.string(), z.unknown())).min(1).max(50),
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
    '/v1/orgs/{orgId}/pos/devices/{deviceId}/sync',
    {
      params: { path: { orgId: seller.org.id, deviceId: parsed.data.deviceId } },
      body: { bills: parsed.data.bills } as never,
    },
  );
  if (!data) {
    const code = (error as { error?: { code?: string } } | undefined)?.error?.code ?? 'failed';
    return json({ error: code }, response.status);
  }
  return json(data);
}
