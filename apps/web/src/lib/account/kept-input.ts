// What a customer typed into a form, kept when the form is refused. The account's forms post to a
// server action that redirects to the page with the refusal as a code (`?error=`), which renders
// the form afresh: a request's brief, an address or a reason typed was lost, and had to be typed
// again. The typed values are kept in the tab (never sent anywhere) from the submit until the form
// is accepted, and put back into the same form when it is shown again after a refusal. The rules
// here are pure (the same as Ops', apps/ops/src/lib/kept-input.ts, without its dialogs); the
// component (components/account/kept-input.tsx) reads and writes the page.

/** One field as typed: a value, or a box ticked or not. */
export interface KeptField {
  name: string;
  kind: 'value' | 'check';
  value: string;
  checked: boolean;
}

export interface Kept {
  /** The page the form is on. */
  path: string;
  /** Which of the page's forms with these same fields it was, counted from 0. */
  index: number;
  fields: KeptField[];
  /** When it was submitted (ms). */
  at: number;
  /** Whether the page came back with a refusal since. */
  refused: boolean;
}

/** Where the tab keeps it. */
export const KEPT_KEY = 'web:kept-input';
/** How long typed input is worth putting back. */
export const KEEP_MS = 10 * 60_000;

/** Control types never kept: nothing typed (buttons, hidden), a secret, or a file. */
const NEVER = new Set(['hidden', 'password', 'file', 'submit', 'button', 'reset', 'image']);

/** Whether a control's value is kept: named, typed by a person, and not a secret or a code. */
export const keepable = (type: string, name: string, autoComplete = ''): boolean =>
  name !== '' && !name.startsWith('$') && !NEVER.has(type) && autoComplete !== 'one-time-code';

/** A form's identity on its page: its kept fields' names, in order. */
export const signature = (fields: readonly Pick<KeptField, 'name'>[]): string =>
  fields.map((f) => f.name).join('\n');

/**
 * Pages that say what became of a form in a parameter of their own (an order's parts, a
 * project's price term), with the values that mean it was accepted; any other value is a refusal.
 */
export const OWN_OUTCOMES: Readonly<Record<string, readonly string[]>> = {
  returns: ['credited'],
  receiving: ['received', 'inspected', 'corrected'],
  certificate: ['checked'],
  handover: ['booked', 'unbooked', 'disputed'],
  transport: ['asked', 'withdrawn'],
  deliveryCode: ['renewed'],
  fulfilment: ['approved', 'declined'],
  term: ['agreed', 'declined'],
};

/** What the page's address says became of the form: refused (`?error=`, or an own parameter's
 * refusal), accepted (`?notice=`, or an own parameter's success), or nothing yet. */
export function pageSays(query: URLSearchParams): { hasError: boolean; hasNotice: boolean } {
  let hasError = query.has('error');
  let hasNotice = query.has('notice');
  for (const [param, accepted] of Object.entries(OWN_OUTCOMES)) {
    const value = query.get(param);
    if (value === null) continue;
    if (accepted.includes(value)) hasNotice = true;
    else hasError = true;
  }
  return { hasError, hasNotice };
}

export interface Here {
  path: string;
  hasError: boolean;
  hasNotice: boolean;
  now: number;
}

/**
 * What becomes of what was kept, on the page now shown: forgotten once the form was accepted (a
 * notice), the person left the page, or it grew old; marked refused when the page says so; and
 * put back only after a refusal.
 */
export function nextStep(kept: Kept, here: Here): { kept: Kept | null; restore: boolean } {
  if (here.hasNotice || here.path !== kept.path || here.now - kept.at > KEEP_MS) {
    return { kept: null, restore: false };
  }
  const refused = kept.refused || here.hasError;
  const next = refused === kept.refused ? kept : { ...kept, refused };
  return { kept: next, restore: refused };
}

/** A field as the form shows it now: `untouched` while it still holds what it was rendered with. */
export type ShownField = KeptField & { untouched: boolean };

/**
 * The positions to write back: only into a form with the very same fields, only where the field
 * still shows what it was rendered with (never over something typed since), and only where the
 * kept value differs.
 */
export function toWrite(kept: readonly KeptField[], shown: readonly ShownField[]): number[] {
  if (signature(kept) !== signature(shown)) return [];
  return kept.flatMap((field, i) => {
    const now = shown[i]!;
    if (!now.untouched || now.kind !== field.kind) return [];
    const same = field.kind === 'check' ? now.checked === field.checked : now.value === field.value;
    return same ? [] : [i];
  });
}

/** What was kept, read from the tab's storage; null for none or anything unreadable. */
export function parseKept(raw: string | null): Kept | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Kept>;
    const ok =
      typeof value.path === 'string' &&
      typeof value.index === 'number' &&
      typeof value.at === 'number' &&
      Array.isArray(value.fields) &&
      value.fields.every(
        (f) =>
          typeof f?.name === 'string' &&
          (f.kind === 'value' || f.kind === 'check') &&
          typeof f.value === 'string' &&
          typeof f.checked === 'boolean',
      );
    return ok ? { ...(value as Kept), refused: value.refused === true } : null;
  } catch {
    return null;
  }
}
