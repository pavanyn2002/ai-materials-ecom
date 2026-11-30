'use server';
// A presales agent's steps on one lead (crm.md §3, §11): move it through the pipeline, close or
// reopen it, assign it, log a call or note, save the qualification, set or clear the follow-up,
// book a consultation or site visit, and start a project from it (projects.md §12). Each checks
// the staff member may work leads, calls core-api as them (which checks the stage and audits who
// acted), and comes back to the lead with a notice or the API's refusal as a code.
import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { crmError, LEAD_ID } from '../../../../lib/crm';
import {
  moveNotice,
  parseActivity,
  parseAssignee,
  parseBooking,
  parseFollowUp,
  parseMove,
  parseQualification,
} from '../../../../lib/crm-forms';
import { isIdempotencyKey } from '../../../../lib/finance';
import { handoffError, parseStart, STARTED_NOTICE } from '../../../../lib/lead-handoff';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const back = (id: string, params: { notice?: NoticeCode; error?: string }, anchor = ''): never =>
  redirect(`${withQuery(`/crm/${id}`, params)}${anchor}`);

/** The lead from the form, and an API client for a staff member who may work it. */
async function context(form: FormData, anchor: string) {
  const id = String(form.get('leadId') ?? '');
  if (!LEAD_ID.test(id)) redirect('/crm');
  const staff = await requireStaff();
  if (!can(staff, 'crm:manage')) back(id, { error: 'crm_forbidden' }, anchor);
  return { id, api: coreApi(staff.token), params: { path: { id } } };
}

const refused = (id: string, error: unknown, anchor: string) =>
  back(id, { error: crmError(errorCode(error)) }, anchor);

/** Moving on, closing (lost or junk, with a reason) and reopening share core-api's one route. */
const MOVE_ANCHORS: Record<string, string> = { close: '#close', reopen: '#reopen' };

export async function moveLead(form: FormData) {
  const anchor = MOVE_ANCHORS[String(form.get('step'))] ?? '#move';
  const { id, api, params } = await context(form, anchor);
  const parsed = parseMove(form);
  if (!parsed.ok) return back(id, { error: parsed.error }, anchor);
  const { error } = await api.POST('/admin/crm/leads/{id}/status', { params, body: parsed.value });
  if (error) return refused(id, error, anchor);
  back(id, { notice: moveNotice(parsed.value.status) });
}

export async function assignLead(form: FormData) {
  const { id, api, params } = await context(form, '#assign');
  const parsed = parseAssignee(form);
  if (!parsed.ok) return back(id, { error: parsed.error }, '#assign');
  const { error } = await api.POST('/admin/crm/leads/{id}/assign', { params, body: parsed.value });
  if (error) return refused(id, error, '#assign');
  back(id, { notice: 'lead_assigned' });
}

export async function logActivity(form: FormData) {
  const { id, api, params } = await context(form, '#activity');
  const parsed = parseActivity(form);
  if (!parsed.ok) return back(id, { error: parsed.error }, '#activity');
  const { error } = await api.POST('/admin/crm/leads/{id}/activities', {
    params,
    body: parsed.value,
  });
  if (error) return refused(id, error, '#activity');
  back(id, { notice: parsed.value.kind === 'call' ? 'lead_call_logged' : 'lead_noted' });
}

export async function saveQualification(form: FormData) {
  const { id, api, params } = await context(form, '#qualification');
  const parsed = parseQualification(form);
  if (!parsed.ok) return back(id, { error: parsed.error }, '#qualification');
  const { error } = await api.PUT('/admin/crm/leads/{id}/qualification', {
    params,
    body: parsed.value,
  });
  if (error) return refused(id, error, '#qualification');
  back(id, { notice: 'lead_qualified' });
}

export async function setFollowUp(form: FormData) {
  const { id, api, params } = await context(form, '#follow-up');
  const parsed = parseFollowUp(form, new Date());
  if (!parsed.ok) return back(id, { error: parsed.error }, '#follow-up');
  const { error } = await api.PUT('/admin/crm/leads/{id}/follow-up', {
    params,
    body: parsed.value,
  });
  if (error) return refused(id, error, '#follow-up');
  back(id, { notice: 'follow_up_set' });
}

export async function clearFollowUp(form: FormData) {
  const { id, api, params } = await context(form, '#follow-up');
  const { error } = await api.PUT('/admin/crm/leads/{id}/follow-up', {
    params,
    body: { at: null },
  });
  if (error) return refused(id, error, '#follow-up');
  back(id, { notice: 'follow_up_cleared' });
}

/**
 * A booking through Scheduling with an Idempotency-Key (ADR-0023): the one the form was rendered
 * with, so a double submit books once; a fresh one if the form came without it.
 */
export async function bookForLead(form: FormData) {
  const { id, api } = await context(form, '#book');
  const parsed = parseBooking(form, new Date());
  if (!parsed.ok) return back(id, { error: parsed.error }, '#book');
  const sent = String(form.get('idempotencyKey') ?? '');
  const key = isIdempotencyKey(sent) ? sent : randomUUID();
  const { error } = await api.POST('/admin/crm/leads/{id}/bookings', {
    params: { path: { id }, header: { 'idempotency-key': key } },
    body: parsed.value,
  });
  if (error) return refused(id, error, '#book');
  back(id, { notice: 'lead_booked' });
}

/**
 * A project from the lead (projects.md §12), with an Idempotency-Key as for bookings. Starting one
 * needs project access as well as lead access; it lands on the new project's page.
 */
export async function startProject(form: FormData) {
  const { id, api, params } = await context(form, '#start-project');
  const staff = await requireStaff();
  if (!can(staff, 'projects:manage')) back(id, { error: 'handoff_forbidden' }, '#start-project');
  const lead = await api.GET('/admin/crm/leads/{id}', { params });
  if (!lead.data) return refused(id, lead.error, '#start-project');
  const parsed = parseStart(form, lead.data.lead);
  if (!parsed.ok) return back(id, { error: parsed.error }, '#start-project');
  const sent = String(form.get('idempotencyKey') ?? '');
  const key = isIdempotencyKey(sent) ? sent : randomUUID();
  const { data, error } = await api.POST('/admin/crm/leads/{id}/project', {
    params: { path: { id }, header: { 'idempotency-key': key } },
    body: parsed.value,
  });
  if (!data) return back(id, { error: handoffError(errorCode(error)) }, '#start-project');
  const notice = STARTED_NOTICE[data.owner.outcome];
  redirect(withQuery(`/projects/${data.project.id}`, { notice }));
}
