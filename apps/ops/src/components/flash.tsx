// What happened after an action, from the `?notice=` or `?error=` code a server action redirected
// with: a notice in green, an error in red, each with a word as well as a colour. Announced. In
// The admin's look (TF-UI-30): @brand/site-ui's Alert, its own `data-ds` root, so it sits in a
// rebuilt page and a legacy one alike.
import { Alert } from '@brand/site-ui';
import { LEGACY_GAP } from './ds';
import { errorText, noticeText } from '../lib/messages';

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** One value of a query parameter. */
export const one = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

export function Flash({
  notice,
  error,
}: {
  notice?: string | undefined;
  error?: string | undefined;
}) {
  const ok = noticeText(notice);
  const bad = errorText(error);
  return (
    <>
      {ok && (
        <Alert tone="success" data-slot="flash" className={LEGACY_GAP}>
          <strong>Done.</strong> {ok}
        </Alert>
      )}
      {bad && (
        <Alert tone="danger" data-slot="flash" className={LEGACY_GAP}>
          <strong>Not done.</strong> {bad}
        </Alert>
      )}
    </>
  );
}
