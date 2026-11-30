'use server';
// The counter's set-up and its bills (seller-pos.md §4): owners set the series and register or
// retire tablets and close blocks (Q1); members take returns and settle credit at the counter.
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { errorCode, type NoticeCode } from '../../../lib/messages';
import { LOCATION_ID, withQuery } from '../../../lib/paths';
import { coreApi, requireOwner, requireSeller } from '../../../lib/session';

const SETUP = '/pos/setup';
const DEVICE_ID = /^pdv_[0-9A-HJKMNP-TV-Z]{26}$/;
const BLOCK_ID = /^pnb_[0-9A-HJKMNP-TV-Z]{26}$/;
const BILL_ID = /^pbl_[0-9A-HJKMNP-TV-Z]{26}$/;

const back = (page: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(page, params));

const Settings = z.object({
  prefix: z.string().trim().min(1).max(3),
  upiId: z.string().trim().max(330),
  upiName: z.string().trim().max(60),
  blockSize: z.coerce.number().int(),
});

export async function savePosSettings(form: FormData) {
  const seller = await requireOwner(SETUP);
  const parsed = Settings.safeParse(Object.fromEntries(form));
  if (!parsed.success) return back(SETUP, { error: 'form' });
  const { upiId, upiName, ...rest } = parsed.data;
  const { error } = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/pos/settings', {
    params: { path: { orgId: seller.org.id } },
    body: { ...rest, upiId: upiId || null, upiName: upiName || null },
  });
  if (error) return back(SETUP, { error: errorCode(error) });
  return back(SETUP, { notice: 'pos_settings_saved' });
}

const Register = z.object({
  locationId: z.string().regex(LOCATION_ID),
  name: z.string().trim().min(1).max(60),
});

export async function registerDevice(form: FormData) {
  const seller = await requireOwner(SETUP);
  const parsed = Register.safeParse(Object.fromEntries(form));
  if (!parsed.success) return back(SETUP, { error: 'form' });
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/pos/devices', {
    params: { path: { orgId: seller.org.id } },
    body: parsed.data,
  });
  if (error) return back(SETUP, { error: errorCode(error) });
  return back(SETUP, { notice: 'pos_device_registered' });
}

export async function retireDevice(form: FormData) {
  const seller = await requireOwner(SETUP);
  const deviceId = String(form.get('deviceId') ?? '');
  if (!DEVICE_ID.test(deviceId)) return back(SETUP, { error: 'form' });
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/pos/devices/{deviceId}/retire',
    {
      params: { path: { orgId: seller.org.id, deviceId } },
    },
  );
  if (error) return back(SETUP, { error: errorCode(error) });
  return back(SETUP, { notice: 'pos_device_retired' });
}

export async function closeBlock(form: FormData) {
  const seller = await requireOwner(SETUP);
  const blockId = String(form.get('blockId') ?? '');
  if (!BLOCK_ID.test(blockId)) return back(SETUP, { error: 'form' });
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/pos/blocks/{blockId}/close',
    {
      params: { path: { orgId: seller.org.id, blockId } },
    },
  );
  if (error) return back(SETUP, { error: errorCode(error) });
  return back(SETUP, { notice: 'pos_block_closed' });
}

const Return = z.object({
  billId: z.string().regex(BILL_ID),
  clientId: z.uuid(),
  refundMethod: z.enum(['cash', 'upi', 'card', 'credit']),
  reason: z.string().trim().min(3).max(200),
});

/** A return at the counter: the quantities typed per line, resaleable ones back on the shelf. */
export async function returnGoods(form: FormData) {
  const parsed = Return.safeParse(Object.fromEntries(form));
  const page = parsed.success ? `/pos/bills/${parsed.data.billId}` : '/pos/bills';
  const seller = await requireSeller(page);
  if (!parsed.success) return back(page, { error: 'form' });
  const lines = [...form.keys()]
    .filter((k) => /^qty-\d+$/.test(k))
    .map((k) => {
      const lineNo = Number(k.slice(4));
      return {
        lineNo,
        quantity: Number.parseInt(String(form.get(k) ?? '0'), 10) || 0,
        restock: form.get(`restock-${lineNo}`) === 'on',
      };
    })
    .filter((l) => l.quantity > 0);
  if (lines.length === 0) return back(page, { error: 'form' });
  const { billId, ...body } = parsed.data;
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/pos/bills/{billId}/returns',
    {
      params: { path: { orgId: seller.org.id, billId } },
      body: { ...body, lines },
    },
  );
  if (error) return back(page, { error: errorCode(error) });
  return back(page, { notice: 'pos_returned' });
}

const Settle = z.object({
  billId: z.string().regex(BILL_ID),
  method: z.enum(['cash', 'upi', 'card']),
  reference: z.string().trim().max(40).optional(),
});

export async function settleCredit(form: FormData) {
  const parsed = Settle.safeParse(Object.fromEntries(form));
  const page = parsed.success ? `/pos/bills/${parsed.data.billId}` : '/pos/credit';
  const seller = await requireSeller(page);
  if (!parsed.success) return back(page, { error: 'form' });
  const { billId, method, reference } = parsed.data;
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/pos/bills/{billId}/credit/settle',
    {
      params: { path: { orgId: seller.org.id, billId } },
      body: { method, reference: reference || null },
    },
  );
  if (error) return back(page, { error: errorCode(error) });
  return back(page, { notice: 'pos_credit_settled' });
}
