// What the tablet keeps for billing offline (seller-pos.md §4.1): the signed-in business, the
// counter's settings and bill heading, this tablet with its open number blocks and shop, and the
// shop's catalogue. Read as the signed-in seller; the tablet stores it in IndexedDB.
import { NextResponse, type NextRequest } from 'next/server';
import { apiSeller, coreApi } from '../../../../lib/session';

const DEVICE_ID = /^pdv_[0-9A-HJKMNP-TV-Z]{26}$/;

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

const codeOf = (error: unknown) =>
  (error as { error?: { code?: string } } | undefined)?.error?.code ?? 'failed';

export async function GET(request: NextRequest) {
  const who = await apiSeller();
  if ('response' in who) return who.response;
  const { seller } = who;
  const deviceId = request.nextUrl.searchParams.get('deviceId');
  if (!deviceId || !DEVICE_ID.test(deviceId)) return json({ error: 'deviceId' }, 400);
  const api = coreApi(seller.token);
  const path = { orgId: seller.org.id };
  const [pos, device] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/pos', { params: { path } }),
    api.GET('/v1/orgs/{orgId}/pos/devices/{deviceId}', { params: { path: { ...path, deviceId } } }),
  ]);
  if (!pos.data) return json({ error: codeOf(pos.error) }, pos.response.status);
  if (!device.data) return json({ error: codeOf(device.error) }, device.response.status);
  const catalogue = await api.GET('/v1/orgs/{orgId}/pos/catalogue', {
    params: { path, query: { locationId: device.data.locationId } },
  });
  if (!catalogue.data) return json({ error: codeOf(catalogue.error) }, catalogue.response.status);
  return json({
    session: { orgId: seller.org.id, orgName: seller.org.name, userId: seller.userId },
    settings: pos.data.settings,
    heading: pos.data.heading,
    device: device.data,
    catalogue: catalogue.data,
  });
}
