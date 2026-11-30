'use server';
// The AI summary of an order exception (docs/design/grounded-assistance.md §3.5; plan TD-20),
// asked as the staff member. It answers the panel's state rather than redirect: a summary is text
// for the screen, never something to put in a URL, and nothing about the exception changes.
import type { AiPanelState } from '../../../../../lib/ai';
import {
  EXCEPTION_ID,
  summaryState,
  type ExceptionSummary,
} from '../../../../../lib/order-exceptions';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

export async function summariseException(
  _previous: AiPanelState<ExceptionSummary>,
  form: FormData,
): Promise<AiPanelState<ExceptionSummary>> {
  const id = String(form.get('exceptionId') ?? '');
  const staff = await requireStaff();
  if (!EXCEPTION_ID.test(id) || !can(staff, 'commerce:read')) {
    return { status: 'error', message: 'Your role cannot use this assist.' };
  }
  try {
    const { data, response } = await coreApi(staff.token).POST(
      '/admin/order-exceptions/{id}/summary',
      { params: { path: { id } } },
    );
    return summaryState(data, response.status);
  } catch {
    return summaryState(undefined, 0);
  }
}
