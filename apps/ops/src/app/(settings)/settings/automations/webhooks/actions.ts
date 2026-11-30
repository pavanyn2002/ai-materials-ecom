'use server';
// Webhook endpoints' steps (adaptability.md §6.3, R3-29): an endpoint drafted through the register
// (always for a second person, D-ADAPT-3), its signing secret set or rotated (answered this once),
// and a test call. Each needs webhooks:manage, checked here and again by core-api.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  automationError,
  endpointDraftFrom,
  everyProblemOf,
  type TestSend,
} from '../../../../../lib/automation-log';
import { ENDPOINT_KEY } from '../../../../../lib/automations';
import { customiseError, mayDraft } from '../../../../../lib/customise';
import { errorText, withQuery } from '../../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { itemKinds } from '../../customise/data';

export interface EndpointRefusal {
  message: string;
  problems: string[];
  typed: Record<string, string>;
}

export interface SecretState {
  /** The new secret, shown this once. */
  secret?: string | undefined;
  message?: string | undefined;
}

export interface TestState {
  outcome?: TestSend | undefined;
  message?: string | undefined;
}

const typedOf = (form: FormData) =>
  Object.fromEntries(
    ['key', 'name', 'url', 'description', 'note'].map((n) => [n, String(form.get(n) ?? '')]),
  );

const refusal = (code: string, form: FormData, problems: string[] = []): EndpointRefusal => ({
  message: errorText(code) ?? '',
  problems,
  typed: typedOf(form),
});

/** A new endpoint, or a new revision of one (`fixed` names its key). */
export async function saveEndpoint(
  _previous: EndpointRefusal | null,
  form: FormData,
): Promise<EndpointRefusal> {
  const staff = await requireStaff();
  const { kinds, failed } = await itemKinds(staff.token);
  if (failed) return refusal('automations_unavailable', form);
  const kind = kinds.find((k) => k.kind === 'webhook_endpoint');
  if (!kind) return refusal('NOT_FOUND', form);
  if (!mayDraft(kind, staff.permissions)) return refusal('webhooks_forbidden', form);
  const fixed = form.get('fixed');
  const draft = endpointDraftFrom(form, typeof fixed === 'string' && fixed ? fixed : undefined);
  if (!draft.ok) return refusal(draft.error, form);
  let status: string;
  try {
    const { data, error } = await coreApi(staff.token).POST('/admin/customise/items', {
      body: draft.body,
    });
    if (error || !data) return refusal(customiseError(error), form, everyProblemOf(error));
    status = data.status;
  } catch {
    return refusal('automations_unavailable', form);
  }
  revalidatePath('/settings', 'layout');
  const notice = status === 'active' ? 'item_saved' : 'item_drafted';
  redirect(withQuery(`/settings/automations/webhooks/${draft.body.key}`, { notice }));
}

/** W2: a new signing secret, answered this once; the previous one still signs for 24 hours. */
export async function setSecret(
  _previous: SecretState | null,
  form: FormData,
): Promise<SecretState> {
  const staff = await requireStaff();
  if (!can(staff, 'webhooks:manage')) return { message: errorText('webhooks_forbidden') };
  const key = form.get('key');
  if (typeof key !== 'string' || !ENDPOINT_KEY.test(key)) return { message: errorText('form') };
  try {
    const { data, error } = await coreApi(staff.token).POST(
      '/admin/automations/webhook-endpoints/{key}/secret',
      { params: { path: { key } } },
    );
    if (error || !data) return { message: errorText(automationError(error)) };
    revalidatePath(`/settings/automations/webhooks/${key}`);
    return { secret: data.secret };
  } catch {
    return { message: errorText('automations_unavailable') };
  }
}

/** A signed test call to the endpoint now: what it answered. */
export async function sendTest(_previous: TestState | null, form: FormData): Promise<TestState> {
  const staff = await requireStaff();
  if (!can(staff, 'webhooks:manage')) return { message: errorText('webhooks_forbidden') };
  const key = form.get('key');
  if (typeof key !== 'string' || !ENDPOINT_KEY.test(key)) return { message: errorText('form') };
  try {
    const { data, error } = await coreApi(staff.token).POST(
      '/admin/automations/webhook-endpoints/{key}/test',
      { params: { path: { key } } },
    );
    if (error || !data) return { message: errorText(automationError(error)) };
    return { outcome: data };
  } catch {
    return { message: errorText('automations_unavailable') };
  }
}
