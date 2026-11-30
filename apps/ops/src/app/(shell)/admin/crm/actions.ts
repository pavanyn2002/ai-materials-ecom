'use server';
// Presales agents and their scripts and quick replies (crm.md §5, §11): saving an agent or a
// snippet, and pausing or resuming one. Only CRM admins; core-api checks crm:admin again. A pause
// reads the record as it stands now and saves it with only `active` changed.
import { redirect } from 'next/navigation';
import { SNIPPET_ID, USER_ID } from '../../../../lib/crm';
import { parseAgent, parseSnippet } from '../../../../lib/crm-forms';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const PAGE = '/admin/crm';
const back = (anchor: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(`${withQuery(PAGE, params)}${anchor}`);

async function admin(anchor: string) {
  const staff = await requireStaff();
  if (!can(staff, 'crm:admin')) back(anchor, { error: 'crm_admin_forbidden' });
  return coreApi(staff.token);
}

export async function saveAgent(form: FormData) {
  const api = await admin('#agents');
  const parsed = parseAgent(form);
  if (!parsed.ok) return back('#agents', { error: parsed.error });
  const { error } = await api.PUT('/admin/crm/agents', { body: parsed.value });
  if (error) return back('#agents', { error: errorCode(error) });
  back('#agents', { notice: 'agent_saved' });
}

export async function toggleAgent(form: FormData) {
  const api = await admin('#agents');
  const userId = String(form.get('userId') ?? '');
  if (!USER_ID.test(userId)) return back('#agents', { error: 'agent_form' });
  const list = await api.GET('/admin/crm/agents');
  const agent = list.data?.agents.find((a) => a.userId === userId);
  if (!agent) return back('#agents', { error: list.error ? errorCode(list.error) : 'NOT_FOUND' });
  const { error } = await api.PUT('/admin/crm/agents', {
    body: { ...agent, active: !agent.active },
  });
  if (error) return back('#agents', { error: errorCode(error) });
  back('#agents', { notice: agent.active ? 'agent_paused' : 'agent_resumed' });
}

export async function saveSnippet(form: FormData) {
  const api = await admin('#snippets');
  const id = String(form.get('snippetId') ?? '');
  if (id && !SNIPPET_ID.test(id)) return back('#snippets', { error: 'snippet_form' });
  const parsed = parseSnippet(form);
  if (!parsed.ok) return back('#snippets', { error: parsed.error });
  const { error } = id
    ? await api.PUT('/admin/crm/snippets/{id}', {
        params: { path: { id } },
        body: parsed.value,
      })
    : await api.POST('/admin/crm/snippets', { body: parsed.value });
  if (error) return back('#snippets', { error: errorCode(error) });
  back('#snippets', { notice: id ? 'snippet_saved' : 'snippet_created' });
}

export async function toggleSnippet(form: FormData) {
  const api = await admin('#snippets');
  const id = String(form.get('snippetId') ?? '');
  if (!SNIPPET_ID.test(id)) return back('#snippets', { error: 'snippet_form' });
  const list = await api.GET('/admin/crm/snippets');
  const snippet = list.data?.snippets.find((s) => s.id === id);
  if (!snippet)
    return back('#snippets', { error: list.error ? errorCode(list.error) : 'NOT_FOUND' });
  const { id: _id, ...fields } = snippet;
  const { error } = await api.PUT('/admin/crm/snippets/{id}', {
    params: { path: { id } },
    body: { ...fields, active: !snippet.active },
  });
  if (error) return back('#snippets', { error: errorCode(error) });
  back('#snippets', { notice: snippet.active ? 'snippet_paused' : 'snippet_resumed' });
}
