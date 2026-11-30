'use server';
// The customer's support requests (docs/design/support.md §4): open one, write on it (which
// reopens a recently resolved one), and rate it once resolved. Each action checks the session,
// calls core-api as the customer (which enforces S1, S2 and S6), and comes back with a code the
// page turns into fixed words (W5).
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import {
  Comment,
  linkOf,
  Message,
  newRequestPath,
  parseNewRequest,
  Score,
  TICKET_ID,
} from '../../../../lib/account/support';

const ticketPath = (id: string) => `/account/support/${id}`;
const back = (path: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(`${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(params).toString()}`);

export async function openTicket(form: FormData) {
  const here = newRequestPath(linkOf(form.get('about'), form.get('milestoneId')) ?? {});
  const customer = await requireCustomer(here);
  const parsed = parseNewRequest(form);
  if (!parsed.ok) return back(here, { error: parsed.error });
  const { data, error } = await coreApi(customer.token).POST('/v1/support/tickets', {
    body: parsed.value,
  });
  if (!data) return back(here, { error: errorCode(error) });
  back(ticketPath(data.id), { notice: 'ticket_opened' });
}

async function ticket(form: FormData) {
  const id = String(form.get('ticketId') ?? '');
  if (!TICKET_ID.test(id)) redirect('/account/support');
  const customer = await requireCustomer(ticketPath(id));
  return { id, api: coreApi(customer.token), params: { path: { id } } };
}

export async function writeOnTicket(form: FormData) {
  const { id, api, params } = await ticket(form);
  const body = Message.safeParse(form.get('body'));
  if (!body.success) return back(ticketPath(id), { error: 'support_message' });
  const wasResolved = form.get('resolved') === 'true';
  const { data, error } = await api.POST('/v1/support/tickets/{id}/messages', {
    params,
    body: { body: body.data },
  });
  if (!data) return back(ticketPath(id), { error: errorCode(error) });
  back(ticketPath(id), { notice: wasResolved ? 'ticket_reopened' : 'ticket_message' });
}

export async function rateTicket(form: FormData) {
  const { id, api, params } = await ticket(form);
  const score = Score.safeParse(form.get('score'));
  const comment = Comment.safeParse(form.get('comment') ?? '');
  if (!score.success) return back(ticketPath(id), { error: 'support_score' });
  if (!comment.success) return back(ticketPath(id), { error: 'support_comment' });
  const { data, error } = await api.POST('/v1/support/tickets/{id}/csat', {
    params,
    body: { score: score.data, ...(comment.data ? { comment: comment.data } : {}) },
  });
  if (!data) return back(ticketPath(id), { error: errorCode(error) });
  back(ticketPath(id), { notice: 'ticket_rated' });
}
