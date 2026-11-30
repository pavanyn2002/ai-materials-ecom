'use server';
// The styles and rooms (style-quiz.md ST1, §4): add one or change its label, status and order, by
// its kind and code (which never change); Add refuses a code already taken rather than overwrite
// it. core-api checks catalogue:manage again and audits it.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { readStyleTerm, styleError, termExists } from '../../../../lib/style';
import { styleTermsOf } from '../data';

const PAGE = '/catalogue/style-terms';
const text = (form: FormData, name: string) => String(form.get(name) ?? '');
const go = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(PAGE, params));

export async function saveStyleTerm(form: FormData) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) return go({ error: 'catalogue_forbidden' });
  const read = readStyleTerm({
    kind: text(form, 'kind'),
    code: text(form, 'code'),
    label: text(form, 'label'),
    status: text(form, 'status'),
    position: text(form, 'position'),
  });
  if (!read.ok) return go({ error: read.error });
  const { kind, code, ...body } = read.body;
  // shortcut: checked against the list just read, so two adds racing may still both write; core-api
  // has one PUT for add and change. Upgrade with a create-only call if that ever matters.
  if (form.get('intent') === 'add' && termExists(await styleTermsOf(staff), kind, code)) {
    return go({ error: 'style_code_taken' });
  }
  const { error } = await coreApi(staff.token).PUT('/admin/growth/style-terms/{kind}/{code}', {
    params: { path: { kind, code } },
    body,
  });
  if (error) return go({ error: styleError(errorCode(error)) });
  revalidatePath(PAGE);
  go({ notice: 'style_term_saved' });
}
