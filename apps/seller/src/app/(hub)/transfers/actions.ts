'use server';
// Branch transfers (docs/design/branch-transfers.md §6; plan TD-21): an owner sends units of a
// product from one of its addresses to another, records what arrived (with damage or a shortfall
// and why), cancels one on the way, or reverses a received one. Each goes to core-api with the
// Idempotency-Key its form was rendered with, so a double submit moves units once (B8).
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../../lib/messages';
import { withQuery } from '../../../lib/paths';
import { coreApi, requireOwner, type Seller } from '../../../lib/session';
import {
  isFormKey,
  reasonBody,
  receiptBody,
  sendBody,
  TRANSFER_ID,
  transferError,
  type Read,
} from '../../../lib/transfers';

const PAGE = '/transfers';

const back = (params: { notice?: NoticeCode; error?: string }, anchor = ''): never =>
  redirect(withQuery(PAGE, params) + anchor);

const fieldsOf = (form: FormData, names: readonly string[]) =>
  Object.fromEntries(names.map((name) => [name, String(form.get(name) ?? '')]));

/** The owner acting and the form's key; a form without one of ours is sent back. */
async function acting(form: FormData, anchor: string) {
  const seller = await requireOwner(PAGE);
  const key = String(form.get('idempotencyKey') ?? '');
  if (!isFormKey(key)) return back({ error: 'form' }, anchor);
  return { seller, key };
}

/** core-api's answer as the page's notice, or its refusal in the page's words. */
function answer(error: unknown, notice: NoticeCode, anchor: string): never {
  if (error) return back({ error: transferError(errorCode(error)) }, anchor);
  return back({ notice });
}

/** "Send stock". */
export async function sendTransfer(form: FormData) {
  const { seller, key } = await acting(form, '#send');
  const read = sendBody(
    fieldsOf(form, ['fromOfferId', 'toLocationId', 'quantity', 'reference', 'note']),
  );
  if ('error' in read) return back({ error: read.error }, '#send');
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/stock-transfers', {
    params: { path: { orgId: seller.org.id }, header: { 'idempotency-key': key } },
    body: read.body,
  });
  return answer(error, 'transfer_sent', '#send');
}

/** The transfer a step names, and the place on the page to come back to. */
function stepOn(form: FormData) {
  const transferId = String(form.get('transferId') ?? '');
  if (!TRANSFER_ID.test(transferId)) return back({ error: 'form' });
  return { transferId, anchor: `#${transferId}` };
}

async function step(
  seller: Seller,
  key: string,
  transferId: string,
  which: 'receipt' | 'cancel' | 'reversal',
  read: Read<object>,
  anchor: string,
) {
  if ('error' in read) return back({ error: read.error }, anchor);
  const params = { path: { orgId: seller.org.id, transferId }, header: { 'idempotency-key': key } };
  const api = coreApi(seller.token);
  if (which === 'receipt') {
    const { error } = await api.POST('/v1/orgs/{orgId}/stock-transfers/{transferId}/receipt', {
      params,
      body: read.body as { received: number; damaged: number; reason?: string },
    });
    return answer(error, 'transfer_received', anchor);
  }
  const body = read.body as { reason: string };
  if (which === 'cancel') {
    const { error } = await api.POST('/v1/orgs/{orgId}/stock-transfers/{transferId}/cancel', {
      params,
      body,
    });
    return answer(error, 'transfer_cancelled', anchor);
  }
  const { error } = await api.POST('/v1/orgs/{orgId}/stock-transfers/{transferId}/reversal', {
    params,
    body,
  });
  return answer(error, 'transfer_reversed', anchor);
}

/** "Receive": units whole and damaged, the rest short, with a reason when any are not whole. */
export async function receiveTransfer(form: FormData) {
  const { transferId, anchor } = stepOn(form);
  const { seller, key } = await acting(form, anchor);
  const sent = Number(form.get('sent') ?? '');
  if (!Number.isInteger(sent) || sent < 1) return back({ error: 'form' }, anchor);
  const read = receiptBody(fieldsOf(form, ['received', 'damaged', 'reason']), sent);
  return step(seller, key, transferId, 'receipt', read, anchor);
}

/** "Cancel": the units go back to the address they left. */
export async function cancelTransfer(form: FormData) {
  const { transferId, anchor } = stepOn(form);
  const { seller, key } = await acting(form, anchor);
  return step(seller, key, transferId, 'cancel', reasonBody(fieldsOf(form, ['reason'])), anchor);
}

/** "Reverse": a received transfer booked in error, undone once. */
export async function reverseTransfer(form: FormData) {
  const { transferId, anchor } = stepOn(form);
  const { seller, key } = await acting(form, anchor);
  return step(seller, key, transferId, 'reversal', reasonBody(fieldsOf(form, ['reason'])), anchor);
}
