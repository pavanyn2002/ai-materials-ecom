'use server';
// A document template's editor (adaptability.md §6.4, R3-30; config-console-screens.md): check a
// draft against what activation would refuse (core-api's preview, customise:read, ten a minute),
// and save it as the register's new revision (customise:manage; two people for statutory
// documents and any state's template, as core-api decides). Nothing here renders the HTML: the
// page shows core-api's problems, and the printed sample opens on its own page.
import { LOCALES } from '@platform/contracts/locales';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  DOCUMENT_KIND,
  MAX_TEMPLATE_CHARS,
  templateDraftFrom,
} from '../../../../lib/config-console';
import { customiseError, problemsOf } from '../../../../lib/customise';
import { errorText, withQuery } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

/** What a check or a refused save says: in words, with core-api's problems. */
export interface TemplateCheck {
  ok: boolean;
  message: string;
  problems: string[];
  /** Whether the sample printed (the HTML is on the allow-list). */
  printable: boolean;
}

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};

const refused = (code: string, problems: string[] = []): TemplateCheck => ({
  ok: false,
  message: errorText(code) ?? '',
  problems,
  printable: false,
});

/** The checks activation would run, over the kind's sample: nothing is saved. */
export async function checkTemplate(
  _previous: TemplateCheck | null,
  form: FormData,
): Promise<TemplateCheck> {
  const documentKind = text(form, 'documentKind');
  const html = text(form, 'html');
  if (!DOCUMENT_KIND.test(documentKind)) return refused('form');
  if (html.trim() === '' || html.length > MAX_TEMPLATE_CHARS) return refused('template_html');
  const staff = await requireStaff();
  if (!can(staff, 'customise:read')) return refused('item_forbidden');
  try {
    const { data, error } = await coreApi(staff.token).POST('/admin/customise/documents/preview', {
      body: { documentKind, html, sample: 0 },
    });
    if (error || !data) return refused(customiseError(error), problemsOf(error));
    return {
      ok: data.problems.length === 0,
      message:
        data.problems.length === 0
          ? 'It passes every check activation runs.'
          : 'Activation would refuse it as it is:',
      problems: data.problems,
      printable: data.html !== null,
    };
  } catch {
    return refused('customise_unavailable');
  }
}

/** The template as a new revision: in force at once where one person may, else a draft. */
export async function saveTemplate(
  _previous: TemplateCheck | null,
  form: FormData,
): Promise<TemplateCheck> {
  const read = templateDraftFrom(
    {
      documentKind: text(form, 'documentKind'),
      scope: text(form, 'scope'),
      language: text(form, 'language'),
      variableSet: text(form, 'variableSet'),
      html: text(form, 'html'),
      note: text(form, 'note'),
    },
    LOCALES,
  );
  if (!read.ok) return refused(read.error);
  const staff = await requireStaff();
  if (!can(staff, 'customise:manage')) return refused('item_forbidden');
  let saved: { status: string; key: string };
  try {
    const { data, error } = await coreApi(staff.token).POST('/admin/customise/items', {
      body: read.draft,
    });
    if (error || !data) return refused(customiseError(error), problemsOf(error));
    saved = { status: data.status, key: data.key };
  } catch {
    return refused('customise_unavailable');
  }
  revalidatePath('/settings', 'layout');
  const notice = saved.status === 'active' ? 'item_saved' : 'item_drafted';
  redirect(
    withQuery(`/settings/customise/${read.draft.kind}/${encodeURIComponent(saved.key)}`, {
      notice,
    }),
  );
}
