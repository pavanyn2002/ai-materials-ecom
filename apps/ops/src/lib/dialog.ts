// The list-and-modal pattern's state in the URL (TF-UI-31): a master's "Add" or "Edit" form opens
// as a dialog when the page's query names it (`?dialog=add`, `?dialog=edit:hyderabad`). The link
// that opens it works before the page hydrates and without script, the dialog is server-rendered,
// and the page's other filters stay put. A form's action redirects to the list with its notice or
// error, which drops the parameter and so closes the dialog.

/** The query parameter that names the open dialog. */
export const DIALOG_PARAM = 'dialog';

/** Names a dialog: a word, optionally a colon and the record's key (`edit:hyderabad`). */
const DIALOG_KEY = /^[a-z][a-z0-9-]{0,39}(:[A-Za-z0-9._~-]{1,120})?$/;

/** Outcomes and the dialog itself are never carried into another dialog's or the list's link. */
const DROPPED = new Set([DIALOG_PARAM, 'notice', 'error']);

type Query = Record<string, string | string[] | undefined>;

/** The dialog the query opens, or undefined when it names none or a malformed one. */
export function openDialog(query: Query): string | undefined {
  const raw = query[DIALOG_PARAM];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value && DIALOG_KEY.test(value) ? value : undefined;
}

/** Whether `key` can name a dialog (a record key too long or odd for one gets no dialog). */
export const isDialogKey = (key: string): boolean => DIALOG_KEY.test(key);

/** A dialog's key for one record: `edit:hyderabad`. */
export const dialogKey = (action: string, record?: string): string =>
  record === undefined ? action : `${action}:${record}`;

/**
 * The page's link with `key`'s dialog open, or (no key) closed: the query's other parameters are
 * kept, in their order, except outcomes and the dialog.
 */
export function dialogHref(path: string, query: Query, key?: string): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (DROPPED.has(name) || value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) params.append(name, item);
  }
  if (key !== undefined) {
    if (!DIALOG_KEY.test(key)) throw new Error(`dialog key "${key}" is not a dialog's name`);
    params.set(DIALOG_PARAM, key);
  }
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}
