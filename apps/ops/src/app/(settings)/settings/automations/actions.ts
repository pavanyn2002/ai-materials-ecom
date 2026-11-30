'use server';
// The automations console's steps (adaptability.md §6.3, R3-29): a rule saved from the builder
// through the register (in force at once for staff-only rules, a draft for a second person
// otherwise), its 7-day dry run, and a call replayed. Each reads the builder's form again with the
// rules the page checked (lib/automations.ts) before core-api checks them a third time; a refusal
// comes back with core-api's problems, every one.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  automationError,
  automationsPath,
  everyProblemOf,
  type DryRunResult,
} from '../../../../lib/automation-log';
import { CALL_ID, ruleDraftFrom } from '../../../../lib/automations';
import { customiseError, mayDraft } from '../../../../lib/customise';
import { errorText, withQuery } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { itemKinds } from '../customise/data';

export interface RuleRefusal {
  message: string;
  problems: string[];
}

export interface DryRunState {
  result?: DryRunResult | undefined;
  message?: string | undefined;
  problems: string[];
}

const refusal = (code: string, problems: string[] = []): RuleRefusal => ({
  message: errorText(code) ?? '',
  problems,
});

/** A rule from the builder: a new key, or a new revision of one. */
export async function saveAutomation(
  _previous: RuleRefusal | null,
  form: FormData,
): Promise<RuleRefusal> {
  const staff = await requireStaff();
  const { kinds, failed } = await itemKinds(staff.token);
  if (failed) return refusal('automations_unavailable');
  const kind = kinds.find((k) => k.kind === 'automation');
  if (!kind) return refusal('NOT_FOUND');
  if (!mayDraft(kind, staff.permissions)) return refusal('item_forbidden');
  const draft = ruleDraftFrom(form);
  if (!draft.ok) return refusal(draft.error, draft.problems);
  let status: string;
  try {
    const { data, error } = await coreApi(staff.token).POST('/admin/customise/items', {
      body: {
        kind: 'automation',
        key: draft.key,
        body: draft.body,
        ...(draft.note ? { note: draft.note } : {}),
      },
    });
    if (error || !data) return refusal(customiseError(error), everyProblemOf(error));
    status = data.status;
  } catch {
    return refusal('automations_unavailable');
  }
  revalidatePath('/settings', 'layout');
  const notice = status === 'active' ? 'item_saved' : 'item_drafted';
  redirect(withQuery(`/settings/automations/${draft.key}`, { notice }));
}

/** The builder's rule over the last seven days, read only (`POST /admin/automations/dry-run`). */
export async function dryRunAutomation(
  _previous: DryRunState | null,
  form: FormData,
): Promise<DryRunState> {
  const staff = await requireStaff();
  if (!can(staff, 'customise:read')) {
    return { message: errorText('item_forbidden'), problems: [] };
  }
  const draft = ruleDraftFrom(form);
  if (!draft.ok) return { message: errorText(draft.error), problems: draft.problems };
  // A saved rule's round robin goes on from its runs; a new key has none.
  const saved = form.get('saved') === 'true';
  try {
    const { data, error } = await coreApi(staff.token).POST('/admin/automations/dry-run', {
      body: { body: draft.body, ...(saved ? { key: draft.key } : {}) },
    });
    if (error || !data) {
      return { message: errorText(automationError(error)), problems: everyProblemOf(error) };
    }
    return { result: data, problems: [] };
  } catch {
    return { message: errorText('automations_unavailable'), problems: [] };
  }
}

/** A dead or delivered call goes again (webhooks:manage); back to the page it was replayed on. */
export async function replayCall(form: FormData) {
  const staff = await requireStaff();
  const back = automationsPath(form.get('returnTo'));
  const id = form.get('id');
  if (typeof id !== 'string' || !CALL_ID.test(id)) redirect(withQuery(back, { error: 'form' }));
  if (!can(staff, 'webhooks:manage')) redirect(withQuery(back, { error: 'webhooks_forbidden' }));
  let refused: string | null = null;
  try {
    const { error } = await coreApi(staff.token).POST('/admin/automations/calls/{id}/replay', {
      params: { path: { id } },
    });
    if (error) refused = automationError(error, 'call');
  } catch {
    refused = 'automations_unavailable';
  }
  if (refused) redirect(withQuery(back, { error: refused }));
  revalidatePath(back);
  redirect(withQuery(back, { notice: 'call_replayed' }));
}
