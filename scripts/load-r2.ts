// R2's part of `pnpm load:setup` (R2-70, docs/design/security-and-load.md §10): what
// `scripts/load/r2.js` needs for R2's hot paths on the local stack after `pnpm smoke`. A coupon
// and an automatic promotion live in Pricing; every load customer's cart holds the smoke seller's
// tiles with the coupon applied; the smoke seller gets fresh POS tablets, each with two blocks of
// numbers, and a priced bill to repeat; a photo for search by photo is written beside the
// fixtures.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import type { createCoreApiClient } from '../packages/contracts/src/clients/core-api/index';
import { check } from './smoke-kit';

type CoreApi = ReturnType<typeof createCoreApiClient>;

/** The load test's own codes; a rerun finds them again by name. */
export const LOAD_COUPON = 'LOADR2';
const COUPON_NAME = 'Load test coupon (R2-70)';
const AUTOMATIC_NAME = 'Load test automatic offer (R2-70)';
/** Tablets registered per run, two blocks each; the k6 script splits them between its runs. */
const POS_DEVICES = Number(process.env.LOAD_POS_DEVICES ?? 10);
const POS_BLOCK_SIZE = 500;

export interface R2Fixtures {
  search: string;
  coupon: string;
  cart: { variantId: string; offerId: string };
  pos: {
    /** The smoke seller's session: the tablets bill as their owner. */
    token: string;
    orgId: string;
    locationId: string;
    devices: { id: string; numbers: string[] }[];
    /** One bill's lines and totals as the tablet prices them; numbers and ids vary per call. */
    bill: { lines: unknown[]; totals: Record<string, string>; totalPaise: string };
  };
}

/** A coupon and an automatic promotion, live for a day, with budgets the run cannot spend. */
async function promotions(staff: CoreApi): Promise<void> {
  const listed = await staff.GET('/admin/pricing/promotions');
  check(listed.data, `promotions: ${JSON.stringify(listed.error)}`);
  const now = Date.now();
  const terms = {
    minGoodsPaise: '100000',
    scope: {},
    startsAt: new Date(now - 60_000).toISOString(),
    endsAt: new Date(now + 24 * 3_600_000).toISOString(),
    budgetPaise: '100000000000',
    perCustomer: 100,
    totalUses: null,
    ownerRef: null,
  };
  const wanted = [
    {
      ...terms,
      name: COUPON_NAME,
      kind: 'coupon' as const,
      code: LOAD_COUPON,
      benefit: { kind: 'percent' as const, bps: 1_000, capPaise: '500000' },
    },
    {
      ...terms,
      name: AUTOMATIC_NAME,
      kind: 'automatic' as const,
      code: null,
      benefit: { kind: 'amount' as const, paise: '5000' },
    },
  ];
  for (const body of wanted) {
    const live = listed.data.promotions.find(
      (p) =>
        p.name === body.name && p.status === 'active' && Date.parse(p.endsAt) > now + 3_600_000,
    );
    if (live) continue;
    const created = await staff.POST('/admin/pricing/promotions', { body });
    check(created.data, `promotion ${body.name}: ${JSON.stringify(created.error)}`);
    const moved = await staff.POST('/admin/pricing/promotions/{id}/status', {
      params: { path: { id: created.data.id } },
      body: { move: 'activate', version: created.data.version },
    });
    check(moved.data, `activating ${body.name}: ${JSON.stringify(moved.error)}`);
  }
}

/** Intra-state GST as Pricing's goods-line formula has it: half up, an odd paisa to CGST. */
function priceLine(unitPaise: bigint, quantity: number, gstRateBps: number) {
  const taxable = unitPaise * BigInt(quantity);
  const numerator = taxable * BigInt(gstRateBps);
  const gst = numerator / 10_000n + ((numerator % 10_000n) * 2n >= 10_000n ? 1n : 0n);
  const sgst = gst / 2n;
  return { taxable, cgst: gst - sgst, sgst, total: taxable + gst };
}

/** The smoke seller's tablets: fresh ones per run, each with two blocks of 500 numbers. */
async function pos(
  seller: CoreApi,
  orgId: string,
): Promise<Omit<R2Fixtures['pos'], 'token'> & { item: Item }> {
  const org = { params: { path: { orgId } } };
  const [locations, current] = await Promise.all([
    seller.GET('/v1/orgs/{orgId}/locations', org),
    seller.GET('/v1/orgs/{orgId}/pos', org),
  ]);
  check(current.data, `POS: ${JSON.stringify(current.error)}`);
  const settings = current.data.settings;
  if (settings.blockSize !== POS_BLOCK_SIZE) {
    const saved = await seller.PUT('/v1/orgs/{orgId}/pos/settings', {
      ...org,
      body: {
        prefix: settings.prefix,
        upiId: settings.upiId,
        upiName: settings.upiName,
        blockSize: POS_BLOCK_SIZE,
      },
    });
    check(saved.data, `POS settings: ${JSON.stringify(saved.error)}`);
  }
  let found: { locationId: string; item: Item } | undefined;
  for (const location of locations.data?.locations ?? []) {
    if (location.status !== 'active') continue;
    const catalogue = await seller.GET('/v1/orgs/{orgId}/pos/catalogue', {
      params: { path: { orgId }, query: { locationId: location.id } },
    });
    const item = catalogue.data?.items.find((i) => i.onSale && i.gstRateBps !== null);
    if (item) {
      found = { locationId: location.id, item };
      break;
    }
  }
  check(found, 'the smoke seller sells nothing at a location: run `pnpm smoke`');
  const { locationId, item } = found;
  const devices: R2Fixtures['pos']['devices'] = [];
  const run = new Date().toISOString().slice(5, 16);
  for (let n = 1; n <= POS_DEVICES; n += 1) {
    const device = await seller.POST('/v1/orgs/{orgId}/pos/devices', {
      ...org,
      body: { locationId, name: `Load ${run} #${n}` },
    });
    check(device.data, `POS tablet: ${JSON.stringify(device.error)}`);
    const numbers: string[] = [];
    for (let b = 0; b < 2; b += 1) {
      const block = await seller.POST('/v1/orgs/{orgId}/pos/devices/{deviceId}/blocks', {
        params: { path: { orgId, deviceId: device.data.id } },
      });
      check(block.data, `POS block: ${JSON.stringify(block.error)}`);
      // "KBS/2627/000001": the series, then six digits.
      const series = block.data.first.slice(0, -6);
      for (let seq = block.data.firstNumber; seq <= block.data.lastNumber; seq += 1) {
        numbers.push(`${series}${String(seq).padStart(6, '0')}`);
      }
    }
    devices.push({ id: device.data.id, numbers });
  }
  // One line of two units at the shop's own price: the tablet's formula, paid in cash.
  const line = priceLine(BigInt(item.pricePaise), 2, item.gstRateBps!);
  return {
    orgId,
    locationId,
    devices,
    item,
    bill: {
      lines: [
        {
          offerId: item.offerId,
          quantity: 2,
          unitPricePaise: item.pricePaise,
          gstRateBps: item.gstRateBps,
          mrpPaise: item.mrpPaise,
        },
      ],
      totals: {
        taxablePaise: String(line.taxable),
        cgstPaise: String(line.cgst),
        sgstPaise: String(line.sgst),
        totalPaise: String(line.total),
      },
      totalPaise: String(line.total),
    },
  };
}

type Item = {
  offerId: string;
  variantId: string;
  pricePaise: string;
  mrpPaise: string | null;
  gstRateBps: number | null;
  onSale: boolean;
};

/** Every load customer's cart: the seller's item, the coupon applied (the cart prices both). */
async function carts(customers: CoreApi[], item: Item): Promise<void> {
  for (const customer of customers) {
    const line = await customer.PUT('/v1/cart/lines/{variantId}', {
      params: { path: { variantId: item.variantId } },
      body: { quantity: 10, offerId: item.offerId },
    });
    check(line.data, `cart line: ${JSON.stringify(line.error)}`);
    const coupon = await customer.PUT('/v1/cart/coupon', { body: { code: LOAD_COUPON } });
    check(coupon.data, `cart coupon: ${JSON.stringify(coupon.error)}`);
  }
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes: Buffer) => {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
};

/**
 * A 1,024 × 768 photo-like PNG (the size the browser sends, visual-search.md §4): a lit floor of
 * square tiles with grout lines and a little noise, so the mock embeddings see colour and texture.
 */
export function photo(): Buffer {
  const width = 1_024;
  const height = 768;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  let seed = 7;
  const noise = () => {
    seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff;
    return (seed >> 16) % 9;
  };
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const grout = x % 128 < 3 || y % 128 < 3;
      const light = Math.round(40 * (1 - y / height));
      const base = grout ? [90, 88, 84] : [196 + light / 2, 186 + light / 2, 170 + light / 2];
      for (let c = 0; c < 3; c += 1) {
        raw[row + 1 + x * 3 + c] = Math.min(255, Math.round(base[c]! + noise()));
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8); // bit depth
  header.writeUInt8(2, 9); // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Prepares R2's fixtures and writes the photo to `photoPath`. */
export async function prepareR2(input: {
  search: string;
  staff: CoreApi;
  seller: CoreApi;
  sellerToken: string;
  sellerOrgId: string;
  customers: CoreApi[];
  photoPath: string;
}): Promise<R2Fixtures> {
  await promotions(input.staff);
  const { item, ...pos2 } = await pos(input.seller, input.sellerOrgId);
  await carts(input.customers, item);
  writeFileSync(input.photoPath, photo());
  return {
    search: input.search,
    coupon: LOAD_COUPON,
    cart: { variantId: item.variantId, offerId: item.offerId },
    pos: { token: input.sellerToken, ...pos2 },
  };
}
