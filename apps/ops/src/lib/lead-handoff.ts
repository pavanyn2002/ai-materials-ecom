// A lead's handoff to a project in Ops (docs/design/projects.md §12, crm.md §12; TP-14): the
// "Start a project" form checked before anything is sent (core-api checks again), when a lead may
// start one, what became of its agent as the project's owner, the refusals in words, and the lead a
// project came from. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { ADDRESS_ID, canBook, isOpenStage, STAGES, USER_ID, type StaffLead } from './crm';
import type { NoticeCode } from './messages';

type Started = CoreApiPaths['/admin/crm/leads/{id}/project']['post'] extends {
  responses: { 201: { content: { 'application/json': infer T } } };
}
  ? T
  : never;
type ProjectList = CoreApiPaths['/admin/projects']['get'] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type StartBody = CoreApiPaths['/admin/crm/leads/{id}/project']['post'] extends {
  requestBody: { content: { 'application/json': infer T } };
}
  ? T
  : never;
export type OwnerOutcome = Started['owner']['outcome'];
export type LeadProject = ProjectList['projects'][number];

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

/** The services a lead is about: its own first, then the qualification's, once each. */
export function leadServices(lead: Pick<StaffLead, 'serviceCode' | 'qualification'>): string[] {
  return [
    ...new Set([
      ...(lead.serviceCode ? [lead.serviceCode] : []),
      ...(lead.qualification?.services ?? []),
    ]),
  ];
}

/** A cancelled project leaves its lead free to start another (LEAD_HAS_PROJECT otherwise). */
export const liveProject = (projects: readonly Pick<LeadProject, 'status'>[]) =>
  projects.some((p) => p.status !== 'cancelled');

/** An open, qualified lead (L7) with services and no live project may start one. */
export const canStartProject = (
  lead: Pick<StaffLead, 'status' | 'qualification' | 'serviceCode'>,
  projects: readonly Pick<LeadProject, 'status'>[],
) =>
  isOpenStage(lead.status) &&
  canBook(lead) &&
  leadServices(lead).length > 0 &&
  !liveProject(projects);

/**
 * The start form: the site's address id, the customer's account id when the lead has none yet,
 * and one of the lead's services. A lead with an account sends none: core-api takes the lead's.
 */
export function parseStart(
  form: FormData,
  lead: Pick<StaffLead, 'userId' | 'serviceCode' | 'qualification'>,
): Parsed<StartBody> {
  const addressId = text(form, 'addressId');
  const customerId = text(form, 'customerId');
  const serviceCode = text(form, 'serviceCode');
  if (!lead.userId && !USER_ID.test(customerId)) return { ok: false, error: 'handoff_customer' };
  if (!ADDRESS_ID.test(addressId)) return { ok: false, error: 'handoff_site' };
  if (serviceCode && !leadServices(lead).includes(serviceCode)) {
    return { ok: false, error: 'handoff_service' };
  }
  return {
    ok: true,
    value: {
      addressId,
      ...(lead.userId ? {} : { customerId }),
      ...(serviceCode ? { serviceCode } : {}),
    },
  };
}

/** What Ops are told once the project is started: whether the agent owns it, or why not. */
export const STARTED_NOTICE: Record<OwnerOutcome, NoticeCode> = {
  named: 'project_started',
  no_agent: 'project_started_no_agent',
  not_eligible: 'project_started_not_eligible',
  unavailable: 'project_started_unavailable',
  agent_changed: 'project_started_agent_changed',
};

/** core-api's refusal as the code Ops words for the start form. */
export function handoffError(code: string): string {
  switch (code) {
    case 'FORBIDDEN':
      return 'handoff_forbidden';
    case 'ADDRESS_NOT_FOUND':
      return 'handoff_address';
    case 'SERVICE_UNAVAILABLE':
      return 'handoff_service_unavailable';
    default:
      return code;
  }
}

/** The lead a project came from, as its page shows it; null for a project without one. */
export function leadLink(
  lead: { id: string; status: string | null } | null,
): { id: string; href: string; label: string } | null {
  if (!lead) return null;
  const stage = lead.status && Object.hasOwn(STAGES, lead.status) ? lead.status : null;
  return {
    id: lead.id,
    href: `/crm/${lead.id}`,
    label: stage ? STAGES[stage as keyof typeof STAGES].label : 'Stage unknown',
  };
}
