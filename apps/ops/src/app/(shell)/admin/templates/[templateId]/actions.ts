'use server';
// A platform template's draft, preview and publication (templates.md §2, §3; T1). The draft's
// JSON is checked to parse here; core-api checks it against the type's schema and says what is
// wrong, which comes back to the page in words. Publishing needs templates:publish.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { parseJsonObject, pretty, refusal, TEMPLATE_ID } from '../../../../../lib/templates';

export interface EditorResult {
  ok: boolean;
  message: string;
  problems: string[];
  /** The rendered document or message channels, as JSON. */
  output?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? '');
const page = (id: string) => `/admin/templates/${id}`;
const refused = (error: unknown): EditorResult => ({ ok: false, ...refusal(error) });
const fail = (message: string, problems: string[] = []): EditorResult => ({
  ok: false,
  message,
  problems,
});

/** The template id from the form and an API client, when the staff member holds `permission`. */
async function context(form: FormData, permission: string) {
  const templateId = text(form, 'templateId');
  if (!TEMPLATE_ID.test(templateId)) return null;
  const staff = await requireStaff();
  if (!can(staff, permission)) return null;
  return { templateId, api: coreApi(staff.token) };
}

export async function saveDraft(_previous: EditorResult | null, form: FormData) {
  const ctx = await context(form, 'templates:manage');
  if (!ctx) return fail('Your role cannot edit templates. Ask an admin for template access.');
  const content = parseJsonObject(text(form, 'content'), 'Content');
  const variables = parseJsonObject(text(form, 'variablesSchema'), 'The variables schema');
  const problems = [content, variables].flatMap((p) => (p.ok ? [] : [p.problem]));
  if (!content.ok || !variables.ok) return fail('Nothing was sent: fix the JSON first.', problems);
  const { data, error } = await ctx.api.PUT('/v1/platform/templates/{templateId}/draft', {
    params: { path: { templateId: ctx.templateId } },
    body: { content: content.value, variablesSchema: variables.value },
  });
  if (error || !data) return refused(error);
  revalidatePath(page(ctx.templateId));
  return {
    ok: true,
    message: `Saved as draft version ${data.latestVersion}. Publish it to put it in use.`,
    problems: [],
  };
}

export async function renderPreview(_previous: EditorResult | null, form: FormData) {
  const ctx = await context(form, 'templates:read');
  if (!ctx) return fail('Your role cannot read templates.');
  const version = Number(text(form, 'version'));
  if (!Number.isInteger(version) || version < 1) return fail('Choose a version to preview.');
  const variables = parseJsonObject(text(form, 'variables'), 'The variables');
  if (!variables.ok) return fail('Nothing was sent: fix the JSON first.', [variables.problem]);
  const { data, error } = await ctx.api.POST('/v1/platform/templates/{templateId}/render', {
    params: { path: { templateId: ctx.templateId } },
    body: { version, variables: variables.value },
  });
  if (error || !data) return refused(error);
  return {
    ok: true,
    message: `Version ${data.version} rendered.`,
    problems: [],
    output: pretty(data.document ?? data.channels ?? {}),
  };
}

async function publication(form: FormData, action: 'publish' | 'unpublish', notice: NoticeCode) {
  const templateId = text(form, 'templateId');
  if (!TEMPLATE_ID.test(templateId)) redirect('/admin/templates');
  const back = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(withQuery(page(templateId), params));
  const staff = await requireStaff();
  if (!can(staff, 'templates:publish')) back({ error: 'templates_forbidden' });
  const path =
    action === 'publish'
      ? '/v1/platform/templates/{templateId}/publish'
      : '/v1/platform/templates/{templateId}/unpublish';
  const { error } = await coreApi(staff.token).POST(path, { params: { path: { templateId } } });
  if (error) back({ error: errorCode(error) });
  revalidatePath(page(templateId));
  back({ notice });
}

export async function publishTemplate(form: FormData) {
  await publication(form, 'publish', 'template_published');
}

export async function unpublishTemplate(form: FormData) {
  await publication(form, 'unpublish', 'template_unpublished');
}

/**
 * A platform template marked advanced, or no longer (pro-subscription.md §1, R3-07): an advanced
 * one is used only by businesses on Pro. Needs templates:manage; core-api audits the change.
 */
export async function setTemplateAdvanced(form: FormData) {
  const templateId = text(form, 'templateId');
  if (!TEMPLATE_ID.test(templateId)) redirect('/admin/templates');
  const back = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(withQuery(page(templateId), params));
  const staff = await requireStaff();
  if (!can(staff, 'templates:manage')) back({ error: 'templates_forbidden' });
  const advanced = text(form, 'advanced') === 'true';
  const { error } = await coreApi(staff.token).PUT('/v1/platform/templates/{templateId}/advanced', {
    params: { path: { templateId } },
    body: { advanced },
  });
  if (error) back({ error: errorCode(error) });
  revalidatePath(page(templateId));
  back({ notice: advanced ? 'template_advanced_on' : 'template_advanced_off' });
}
