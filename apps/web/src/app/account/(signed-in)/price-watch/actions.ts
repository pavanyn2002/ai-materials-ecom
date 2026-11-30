'use server';
// A person watches a product's price, stops a watch and marks an alert read
// (docs/design/price-watch.md W2, W3; TP-07). core-api checks whose watch it is; the page comes
// back with what happened.
import { redirect } from 'next/navigation';
import { errorCode } from '../../../../lib/account/messages';
import {
  ALERT_ID,
  WATCH_ID,
  watchFrom,
  watchNoticeOf,
  type WatchNotice,
} from '../../../../lib/account/price-watch';
import { coreApi, requireCustomer } from '../../../../lib/account/session';

const PAGE = '/account/price-watch';
const back = (notice: WatchNotice): never =>
  redirect(`${PAGE}?${new URLSearchParams({ notice }).toString()}`);

export async function startWatch(form: FormData) {
  const customer = await requireCustomer(PAGE);
  const body = watchFrom(form);
  if (!body) return back('failed');
  const { data, error } = await coreApi(customer.token).POST('/v1/price-watches', { body });
  return back(data ? 'started' : watchNoticeOf(errorCode(error)));
}

export async function stopWatch(form: FormData) {
  const customer = await requireCustomer(PAGE);
  const id = String(form.get('watchId') ?? '');
  if (!WATCH_ID.test(id)) return back('failed');
  const { data } = await coreApi(customer.token).POST('/v1/price-watches/{id}/stop', {
    params: { path: { id } },
  });
  return back(data ? 'stopped' : 'failed');
}

export async function readAlert(form: FormData) {
  const customer = await requireCustomer(PAGE);
  const id = String(form.get('alertId') ?? '');
  if (!ALERT_ID.test(id)) return back('failed');
  const { data } = await coreApi(customer.token).POST('/v1/price-watches/alerts/{id}/read', {
    params: { path: { id } },
  });
  return back(data ? 'read' : 'failed');
}
