'use server';
// The Languages pages' steps (adaptability.md §9, R3-35): a language added or its status changed
// (a new value of `i18n.languages.list`, two people), a pack file checked or imported (a
// spreadsheet is built into a pack here first), the pack in force marked reviewed (a new revision,
// two people), and its message templates made drafts in Templates. core-api checks each again;
// its refusals come back as codes the page puts in words.
//
// The R3-34 routes are not in the generated client yet (contracts are regenerated on the gate);
// they type once it is.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { isLanguageCode, isLocale, type LanguageCode } from '@platform/contracts/locales';
import { customiseError } from '../../../../lib/customise';
import {
  LANGUAGES_KEY,
  languageName,
  languagesPath,
  MAX_PACK_FILE_BYTES,
  packFileText,
  packFits,
  problemList,
  problemsByKey,
  readPackFile,
  reviewedPack,
  reviewerFrom,
  revisionFrom,
  withStatus,
  type AppsCoverage,
  type CsvProblem,
  type KeyProblem,
} from '../../../../lib/languages';
import { withQuery } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { mayEdit, settingsError } from '../../../../lib/settings';
import { checkPack, languageSetting, packCoverage, packItems, packsOf } from './data';

const languagePath = (code: LanguageCode) => `/settings/languages/${code}`;

/** A runtime language's code from a form (English is the catalogues' own), or null. */
function codeFrom(form: FormData): LanguageCode | null {
  const code = form.get('code');
  return isLanguageCode(code) && code !== 'en' ? code : null;
}

/** Runs a core-api write; its refusal as a code, or null when it went through. */
async function attemptWrite(
  call: () => Promise<{ error?: unknown }>,
  refusal: (error: unknown) => string,
  unavailable: string,
): Promise<string | null> {
  try {
    const { error } = await call();
    return error ? refusal(error) : null;
  } catch {
    return unavailable;
  }
}

/**
 * A language added (as a draft) or set hidden, draft or live: the whole list as the setting's new
 * value, which a second person activates (two people, D-ADAPT-3). A runtime language goes live only
 * with a reviewed pack in force (D42); core-api would serve it as a draft otherwise.
 */
export async function setLanguageStatus(form: FormData) {
  const staff = await requireStaff();
  const back = languagesPath(form.get('returnTo'));
  const code = codeFrom(form);
  const status = form.get('status');
  if (!code || typeof status !== 'string') redirect(withQuery(back, { error: 'form' }));
  const setting = await languageSetting(staff.token);
  if (setting.error || !setting.definition) {
    redirect(withQuery(back, { error: setting.error ?? 'settings_unavailable' }));
  }
  if (!mayEdit(setting.definition, staff.permissions)) {
    redirect(withQuery(back, { error: 'language_forbidden' }));
  }
  if (setting.drafts.length > 0) redirect(withQuery(back, { error: 'language_waiting' }));
  const value = withStatus(setting.value, code, status);
  if (!value) redirect(withQuery(back, { error: 'language_step' }));
  if (status === 'live' && !isLocale(code)) {
    const coverage = await packCoverage(staff.token, code);
    if (coverage.data?.reviewStatus !== 'reviewed') {
      redirect(withQuery(back, { error: coverage.error ?? 'language_not_reviewed' }));
    }
  }
  const refused = await attemptWrite(
    () =>
      coreApi(staff.token).POST('/admin/settings/{key}/values', {
        params: { path: { key: LANGUAGES_KEY } },
        body: { value, note: `${languageName(code)}: ${status}` },
      }),
    settingsError,
    'settings_unavailable',
  );
  if (refused) redirect(withQuery(back, { error: refused }));
  revalidatePath('/settings', 'layout');
  redirect(withQuery(back, { notice: 'setting_drafted' }));
}

/** What the import form shows after a check or a refused import. */
export interface PackFormState {
  intent: 'check' | 'import';
  /** A refusal's code; none for a check that went through. */
  error?: string;
  /** core-api's problems by key (and spreadsheet line). */
  problems: KeyProblem[];
  /** The spreadsheet's own problems, by line. */
  lines: CsvProblem[];
  coverage: AppsCoverage | null;
  /** The file as read: a spreadsheet or a pack, and how many translations it holds. */
  from?: 'csv' | 'json';
}

const refusal = (
  intent: PackFormState['intent'],
  error: string,
  more: Partial<PackFormState> = {},
): PackFormState => ({ intent, error, problems: [], lines: [], coverage: null, ...more });

/**
 * A pack file checked (`intent=check`: problems by key and coverage, nothing imported) or imported
 * (`intent=import`: checked again, then drafted in the register; one person unless it carries
 * templates, newly reviewed text, or changes the text of a runtime language whose pack in force
 * was reviewed, R3-11 I18N-1). A spreadsheet keeps the pack in force's templates.
 */
export async function packFileStep(
  _previous: PackFormState | null,
  form: FormData,
): Promise<PackFormState> {
  const staff = await requireStaff();
  const intent = form.get('intent') === 'import' ? 'import' : 'check';
  const code = codeFrom(form);
  if (!code) return refusal(intent, 'form');
  const allowed = intent === 'import' ? 'customise:manage' : 'customise:read';
  if (!can(staff, allowed)) return refusal(intent, 'language_forbidden');
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0 || file.size > MAX_PACK_FILE_BYTES) {
    return refusal(intent, 'language_pack_file');
  }
  const [{ items, error: itemsError }, setting] = await Promise.all([
    packItems(staff.token),
    languageSetting(staff.token),
  ]);
  if (itemsError) return refusal(intent, itemsError);
  const text = packFileText(new Uint8Array(await file.arrayBuffer()));
  if (text === null) return refusal(intent, 'language_pack_encoding');
  const entry = setting.entries.find((e) => e.code === code);
  const read = readPackFile(file.name, text, {
    code,
    endonym: entry?.endonym,
    inForce: packsOf(items, code).body,
  });
  if (!read.ok) return refusal(intent, read.error, { lines: read.problems });
  if (!packFits(read.pack)) return refusal(intent, 'language_pack_large');
  const checked = await checkPack(staff.token, read.pack);
  if (!checked.data) return refusal(intent, checked.error ?? 'customise_unavailable');
  const shown = {
    problems: problemsByKey(checked.data.problems, read.lines),
    coverage: checked.data.coverage,
    from: read.from,
  };
  if (!checked.data.ok) return refusal(intent, 'language_pack_invalid', shown);
  if (intent === 'check') return { intent, lines: [], ...shown };
  let status: string;
  try {
    const { data, error } = await coreApi(staff.token).POST('/admin/i18n/packs', {
      body: { pack: read.pack },
    });
    if (error || !data) {
      const why = customiseError(error);
      return why === 'PACK_INVALID'
        ? refusal(intent, 'language_pack_invalid', {
            ...shown,
            problems: problemsByKey(problemList(error), read.lines),
          })
        : refusal(intent, why, shown);
    }
    status = data.item.status;
  } catch {
    return refusal(intent, 'customise_unavailable');
  }
  revalidatePath('/settings', 'layout');
  const notice = status === 'active' ? 'language_pack_imported' : 'language_pack_drafted';
  redirect(withQuery(languagePath(code), { notice }));
}

/**
 * The pack in force marked reviewed by the translator who reviewed it (D42): a new revision of
 * the same messages, which a second person activates. Only then can a runtime language go live.
 */
export async function markPackReviewed(form: FormData) {
  const staff = await requireStaff();
  const code = codeFrom(form);
  if (!code) redirect(withQuery('/settings/languages', { error: 'form' }));
  const back = languagePath(code);
  if (!can(staff, 'customise:manage')) redirect(withQuery(back, { error: 'language_forbidden' }));
  const reviewer = reviewerFrom(form.get('reviewer'));
  if (!reviewer) redirect(withQuery(back, { error: 'language_reviewer' }));
  const { items, error } = await packItems(staff.token);
  if (error) redirect(withQuery(back, { error }));
  const { inForce, body, drafts } = packsOf(items, code);
  if (!inForce || !body) redirect(withQuery(back, { error: 'language_pack_none' }));
  // The revision the translator reviewed, as the page showed it: a pack imported since is not
  // what they checked, so it is not marked reviewed in their name.
  if (inForce.revision !== revisionFrom(form.get('revision'))) {
    redirect(withQuery(back, { error: 'language_pack_changed' }));
  }
  if (drafts.length > 0) redirect(withQuery(back, { error: 'language_pack_waiting' }));
  if (body.reviewStatus === 'reviewed') redirect(back);
  const refused = await attemptWrite(
    () =>
      coreApi(staff.token).POST('/admin/i18n/packs', {
        body: { pack: reviewedPack(body, reviewer) },
      }),
    (e) => {
      const why = customiseError(e);
      return why === 'PACK_INVALID' ? 'language_pack_invalid' : why;
    },
    'customise_unavailable',
  );
  if (refused) redirect(withQuery(back, { error: refused }));
  revalidatePath('/settings', 'layout');
  redirect(withQuery(back, { notice: 'language_pack_reviewed' }));
}

/** The pack in force's message templates as `<key>.<lang>` drafts in Templates (U8). */
export async function draftPackTemplates(form: FormData) {
  const staff = await requireStaff();
  const code = codeFrom(form);
  if (!code) redirect(withQuery('/settings/languages', { error: 'form' }));
  const back = languagePath(code);
  if (!can(staff, 'templates:manage')) redirect(withQuery(back, { error: 'language_forbidden' }));
  const refused = await attemptWrite(
    () =>
      coreApi(staff.token).POST('/admin/i18n/packs/{lang}/templates', {
        params: { path: { lang: code } },
      }),
    (e) => {
      const why = customiseError(e);
      return why === 'NOT_FOUND' ? 'language_pack_none' : why;
    },
    'customise_unavailable',
  );
  if (refused) redirect(withQuery(back, { error: refused }));
  revalidatePath(back);
  redirect(withQuery(back, { notice: 'language_templates_drafted' }));
}
