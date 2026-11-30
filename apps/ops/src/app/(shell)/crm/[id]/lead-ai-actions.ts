'use server';
// A lead's AI summary (docs/design/ai-assists-ops.md §4), asked as the staff member. It answers
// the panel's state rather than redirect: a draft is text for the screen, never for a URL.
import { panelState, type AiAnswer, type AiPanelState } from '../../../../lib/ai';
import { LEAD_ID } from '../../../../lib/crm';
import { can, coreApi, requireStaff } from '../../../../lib/server';

export interface LeadSummary {
  summary: string;
  needs: string[];
  nextStep: string;
}

export async function summariseLead(
  _previous: AiPanelState<LeadSummary>,
  form: FormData,
): Promise<AiPanelState<LeadSummary>> {
  const id = String(form.get('leadId') ?? '');
  const staff = await requireStaff();
  if (!LEAD_ID.test(id) || !can(staff, 'crm:read')) {
    return { status: 'error', message: 'Your role cannot use this assist.' };
  }
  const { data, response } = await coreApi(staff.token).POST('/admin/crm/leads/{id}/ai/summary', {
    params: { path: { id } },
  });
  return panelState(data as AiAnswer<LeadSummary> | undefined, response.status);
}
