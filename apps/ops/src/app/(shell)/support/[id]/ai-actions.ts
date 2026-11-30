'use server';
// The desk's AI assists (docs/design/ai-assists-ops.md §4): a ticket's summary and a suggested
// reply, asked as the staff member. They answer the panel's state rather than redirect: a draft
// is text for the screen, never something to put in a URL.
import { panelState, type AiAnswer, type AiPanelState } from '../../../../lib/ai';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { TICKET_ID } from '../../../../lib/support';

export interface TicketSummary {
  summary: string;
  customerWants: string;
  openQuestions: string[];
  nextStep: string;
}

const refusedRole = { status: 'error' as const, message: 'Your role cannot use this assist.' };

export async function summariseTicket(
  _previous: AiPanelState<TicketSummary>,
  form: FormData,
): Promise<AiPanelState<TicketSummary>> {
  const id = String(form.get('ticketId') ?? '');
  const staff = await requireStaff();
  if (!TICKET_ID.test(id) || !can(staff, 'support:read')) return refusedRole;
  const { data, response } = await coreApi(staff.token).POST(
    '/admin/support/tickets/{id}/ai/summary',
    { params: { path: { id } } },
  );
  return panelState(data as AiAnswer<TicketSummary> | undefined, response.status);
}

export async function suggestReply(ticketId: string): Promise<AiPanelState<{ reply: string }>> {
  const staff = await requireStaff();
  if (!TICKET_ID.test(ticketId) || !can(staff, 'support:manage')) return refusedRole;
  const { data, response } = await coreApi(staff.token).POST(
    '/admin/support/tickets/{id}/ai/reply',
    { params: { path: { id: ticketId } } },
  );
  return panelState(data as AiAnswer<{ reply: string }> | undefined, response.status);
}
