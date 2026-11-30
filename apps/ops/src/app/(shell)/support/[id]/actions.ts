'use server';
// Support's steps on a ticket (support.md §3, §4): reply or note, assign, escalate, link, set the
// status, and raise a dispute through Projects (S5). Each checks the staff member may manage
// support, calls core-api as them (which checks the state and audits who acted), and comes back to
// the ticket with a notice or the API's refusal as a code.
import { redirect } from 'next/navigation';
import { AI_CALL_ID } from '../../../../lib/ai';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import {
  bodyOf,
  isStatus,
  isTeam,
  issueOf,
  parseLinks,
  supportError,
  TICKET_ID,
  USER_ID,
} from '../../../../lib/support';

const page = (id: string) => `/support/${id}`;
const back = (id: string, params: { notice?: NoticeCode; error?: string }, anchor = ''): never =>
  redirect(`${withQuery(page(id), params)}${anchor}`);

/** The ticket from the form, and an API client for a staff member who may act on it. */
async function context(form: FormData, anchor: string) {
  const id = String(form.get('ticketId') ?? '');
  if (!TICKET_ID.test(id)) redirect('/support');
  const staff = await requireStaff();
  if (!can(staff, 'support:manage')) back(id, { error: 'support_forbidden' }, anchor);
  return { id, staff, api: coreApi(staff.token), params: { path: { id } } };
}

const refused = (id: string, error: unknown, anchor: string) =>
  back(id, { error: supportError(errorCode(error)) }, anchor);

export async function addEntry(form: FormData) {
  const { id, api, params } = await context(form, '#reply');
  const kind = form.get('kind') === 'note' ? 'note' : 'reply';
  const body = bodyOf(form.get('body'));
  if (!body) return back(id, { error: 'support_body' }, '#reply');
  // A reply that began as an AI draft names it (ai-assists-ops.md A2); core-api checks it is ours.
  const aiCallId = String(form.get('aiCallId') ?? '');
  const { error } = await api.POST('/admin/support/tickets/{id}/entries', {
    params,
    body: { kind, body, ...(kind === 'reply' && AI_CALL_ID.test(aiCallId) ? { aiCallId } : {}) },
  });
  if (error) return refused(id, error, '#reply');
  back(id, { notice: kind === 'note' ? 'ticket_noted' : 'ticket_replied' });
}

export async function assignTicket(form: FormData) {
  const { id, staff, api, params } = await context(form, '#assign');
  const team = form.get('team');
  const who = String(form.get('assignee') ?? '');
  if (!isTeam(team)) return back(id, { error: 'support_team' }, '#assign');
  const assigneeId = who === 'me' ? staff.userId : USER_ID.test(who) ? who : null;
  const { error } = await api.POST('/admin/support/tickets/{id}/assign', {
    params,
    body: { team, assigneeId },
  });
  if (error) return refused(id, error, '#assign');
  back(id, { notice: 'ticket_assigned' });
}

export async function escalateTicket(form: FormData) {
  const { id, api, params } = await context(form, '#escalate');
  const team = form.get('team');
  const note = bodyOf(form.get('note'));
  if (!isTeam(team)) return back(id, { error: 'support_team' }, '#escalate');
  if (!note) return back(id, { error: 'support_body' }, '#escalate');
  const { error } = await api.POST('/admin/support/tickets/{id}/escalate', {
    params,
    body: { team, note },
  });
  if (error) return refused(id, error, '#escalate');
  back(id, { notice: 'ticket_escalated' });
}

export async function linkTicket(form: FormData) {
  const { id, api, params } = await context(form, '#links');
  const links = parseLinks(form);
  if (!links.ok || Object.keys(links.value).length === 0) {
    return back(id, { error: 'support_links' }, '#links');
  }
  const { error } = await api.PUT('/admin/support/tickets/{id}/links', {
    params,
    body: links.value,
  });
  if (error) return refused(id, error, '#links');
  back(id, { notice: 'ticket_linked' });
}

export async function setTicketStatus(form: FormData) {
  const { id, api, params } = await context(form, '#status');
  const status = form.get('status');
  if (!isStatus(status)) return back(id, { error: 'support_status' }, '#status');
  const resolution = bodyOf(form.get('resolution'));
  if (status === 'resolved' && !resolution) {
    return back(id, { error: 'RESOLUTION_REQUIRED' }, '#status');
  }
  const { error } = await api.POST('/admin/support/tickets/{id}/status', {
    params,
    body: status === 'resolved' ? { status, resolution: resolution! } : { status },
  });
  if (error) return refused(id, error, '#status');
  back(id, { notice: `ticket_${status}` });
}

export async function raiseDispute(form: FormData) {
  const { id, api, params } = await context(form, '#dispute');
  const issue = issueOf(form.get('issue'));
  if (!issue) return back(id, { error: 'support_issue' }, '#dispute');
  const { error } = await api.POST('/admin/support/tickets/{id}/dispute', {
    params,
    body: { issue },
  });
  if (error) return refused(id, error, '#dispute');
  back(id, { notice: 'ticket_disputed' });
}
