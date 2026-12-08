'use client';
// Keeps what staff typed into a form that is refused (lib/kept-input.ts): on every submit the
// form's typed fields are kept in the tab; when the page comes back with a refusal, they are put
// back into the same form, at once for a form on the page, and when its dialog is opened again
// for a form in a dialog. One instance serves every form of the console; a form that keeps its
// own state (useActionState) is untouched, since its fields no longer show what was rendered.
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { DIALOG_PARAM } from '../lib/dialog';
import {
  KEPT_KEY,
  keepable,
  nextStep,
  parseKept,
  signature,
  toWrite,
  type Kept,
  type ShownField,
} from '../lib/kept-input';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** How long after a submit the page is watched for the refused form (it may redraw in place). */
const WATCH_MS = 20_000;
const TICK_MS = 300;

const isControl = (el: Element): el is Control =>
  el instanceof HTMLInputElement ||
  el instanceof HTMLSelectElement ||
  el instanceof HTMLTextAreaElement;

const isBox = (el: Control): el is HTMLInputElement =>
  el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio');

/** A form's fields a person fills, in order. */
const controlsOf = (form: HTMLFormElement): Control[] =>
  [...form.elements].filter(isControl).filter((el) => !el.disabled && keepable(el.type, el.name));

function untouched(el: Control): boolean {
  if (isBox(el)) return el.checked === el.defaultChecked;
  if (el instanceof HTMLSelectElement) {
    return [...el.options].every((o) => o.selected === o.defaultSelected);
  }
  return el.value === el.defaultValue;
}

const shown = (el: Control): ShownField => ({
  name: el.name,
  kind: isBox(el) ? 'check' : 'value',
  value: el.value,
  checked: isBox(el) ? el.checked : false,
  untouched: untouched(el),
});

/** The page's forms with the same fields as `form`, in order. */
const alike = (wanted: string): HTMLFormElement[] =>
  [...document.forms].filter((f) => signature(controlsOf(f)) === wanted);

/** Writes a value the way typing does, so a field React controls takes it too. */
function write(el: Control, field: { value: string; checked: boolean }): void {
  if (isBox(el)) {
    if (el.checked !== field.checked) el.click();
    return;
  }
  const proto =
    el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, field.value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

const read = (): Kept | null => {
  try {
    return parseKept(window.sessionStorage.getItem(KEPT_KEY));
  } catch {
    return null;
  }
};
const save = (kept: Kept | null): void => {
  try {
    if (kept) window.sessionStorage.setItem(KEPT_KEY, JSON.stringify(kept));
    else window.sessionStorage.removeItem(KEPT_KEY);
  } catch {
    // A tab without storage keeps nothing: the form works as before.
  }
};

/** Puts back what was kept, if this page shows its form after a refusal. */
function settle(): void {
  const kept = read();
  if (!kept) return;
  const query = new URLSearchParams(window.location.search);
  const step = nextStep(kept, {
    path: window.location.pathname,
    dialog: query.get(DIALOG_PARAM),
    hasError: query.has('error'),
    hasNotice: query.has('notice'),
    now: Date.now(),
  });
  if (step.kept !== kept) save(step.kept);
  if (!step.kept || !step.restore) return;
  const form = alike(signature(step.kept.fields))[step.kept.index];
  if (!form) return;
  const controls = controlsOf(form);
  for (const i of toWrite(step.kept.fields, controls.map(shown))) {
    write(controls[i]!, step.kept.fields[i]!);
  }
}

export function KeptInput() {
  const path = usePathname();
  const search = useSearchParams();

  useEffect(() => {
    let watch: ReturnType<typeof setInterval> | undefined;
    const onSubmit = (event: SubmitEvent) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || form.method.toLowerCase() === 'get') return;
      const controls = controlsOf(form);
      if (controls.length === 0) return;
      const fields = controls.map(shown).map(({ untouched: _untouched, ...field }) => field);
      save({
        path: window.location.pathname,
        dialog: new URLSearchParams(window.location.search).get(DIALOG_PARAM),
        index: Math.max(0, alike(signature(fields)).indexOf(form)),
        fields,
        at: Date.now(),
        refused: false,
      });
      // The page may come back at the same address: watch for the form redrawn empty.
      clearInterval(watch);
      const until = Date.now() + WATCH_MS;
      watch = setInterval(() => {
        if (Date.now() > until) clearInterval(watch);
        else settle();
      }, TICK_MS);
    };
    document.addEventListener('submit', onSubmit, true);
    return () => {
      document.removeEventListener('submit', onSubmit, true);
      clearInterval(watch);
    };
  }, []);

  // Each page shown: a refusal marks it, a notice or another page forgets it, its form gets it back.
  useEffect(() => {
    const frame = requestAnimationFrame(settle);
    return () => cancelAnimationFrame(frame);
  }, [path, search]);

  return null;
}
