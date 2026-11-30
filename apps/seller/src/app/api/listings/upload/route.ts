// The bulk upload's dry run and apply (seller-hub.md §4.1, S5): the rows the browser read, sent to
// core-api as the signed-in owner. Seller Hub's own origin and JSON only (S7); the business the
// page was loaded for must still be the active one, so a file never lands in another business.
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { crossSiteRefusal } from '../../../../lib/same-origin';
import { apiSeller, coreApi } from '../../../../lib/session';

const Cell = z.string().max(200);

const Row = z.object({
  line: z.number().int().min(2).max(1_000_000),
  sellerSku: Cell.optional(),
  sku: Cell.optional(),
  gtin: Cell.optional(),
  brand: Cell.optional(),
  model: Cell.optional(),
  attributes: z.record(z.string().max(40), Cell).default({}),
  locationCode: Cell,
  price: Cell,
  mrp: Cell.optional(),
  stock: Cell.optional(),
  leadDays: Cell.optional(),
  minQuantity: Cell.optional(),
  maxQuantity: Cell.optional(),
  unit: Cell.optional(),
  lowStockAt: Cell.optional(),
  status: Cell.optional(),
});

const Body = z.object({
  orgId: z.string().max(40),
  dryRun: z.boolean(),
  rows: z.array(Row).min(1).max(500),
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
  const { orgId, dryRun, rows } = parsed.data;
  if (orgId !== seller.org.id) return json({ error: 'ORG_CHANGED' }, 409);
  if (!seller.isOwner) return json({ error: 'owners_only' }, 403);
  const { data, error, response } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/listings/upload',
    { params: { path: { orgId } }, body: { rows, dryRun } },
  );
  if (!data) {
    const code = (error as { error?: { code?: string } } | undefined)?.error?.code ?? 'failed';
    return json({ error: code }, response.status);
  }
  return json(data);
}
