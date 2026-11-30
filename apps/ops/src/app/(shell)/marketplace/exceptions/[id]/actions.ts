'use server';
// Ops' steps on an order exception (docs/design/supplier-fulfilment.md F8, F9, TD-09;
// ops-order-operations.md, FS-01): take it, give it to another member of staff, answer it as its
// owner and resolve it with the evidence. Each reads its form, checks the staff member manages
// orders, calls core-api as them (which checks the city, the owner and the state, keeps the
// history and audits it) and comes back to the exception with a notice or the refusal as a code.
import { redirect } from 'next/navigation';
import {
  exceptionHref,
  readAssign,
  readRespond,
  readResolve,
  readTake,
  WORKSPACE,
  type Read,
} from '../../../../../lib/exception-workspace';
import { errorCode, withQuery, type NoticeCode } from '../../../../../lib/messages';
import { EXCEPTION_ID } from '../../../../../lib/order-exceptions';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

const back = (id: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(exceptionHref(id), params));

/** The exception the form names, and the client of a staff member who may act on it. */
async function context(form: FormData) {
  const id = String(form.get('exceptionId') ?? '');
  if (!EXCEPTION_ID.test(id)) redirect(WORKSPACE);
  const staff = await requireStaff();
  if (!can(staff, 'commerce:manage')) back(id, { error: 'forbidden' });
  return { id, api: coreApi(staff.token), path: { params: { path: { id } } } };
}

function bodyOf<T>(id: string, read: Read<T>): T {
  return read.ok ? read.body : back(id, { error: read.error });
}

export async function takeException(form: FormData) {
  const { id, api, path } = await context(form);
  const body = bodyOf(id, readTake(form));
  const { error } = await api.POST('/admin/order-exceptions/{id}/take', { ...path, body });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'exception_taken' });
}

export async function assignException(form: FormData) {
  const { id, api, path } = await context(form);
  const body = bodyOf(id, readAssign(form));
  const { error } = await api.POST('/admin/order-exceptions/{id}/assign', { ...path, body });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'exception_assigned' });
}

export async function respondException(form: FormData) {
  const { id, api, path } = await context(form);
  const body = bodyOf(id, readRespond(form));
  const { error } = await api.POST('/admin/order-exceptions/{id}/respond', { ...path, body });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'exception_responded' });
}

export async function resolveException(form: FormData) {
  const { id, api, path } = await context(form);
  const body = bodyOf(id, readResolve(form));
  const { error } = await api.POST('/admin/order-exceptions/{id}/resolve', { ...path, body });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'exception_resolved' });
}
