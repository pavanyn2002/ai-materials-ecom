// The "Search services" box (TF-UI-10; re-skinned in TB-02): a plain GET form to `/services?q=`,
// so it works without scripts and the results page is shareable. The words come from the page.
import { Search } from 'lucide-react';
import { SERVICE_QUERY_MAX } from '../../lib/service-pages';
import { cta } from './sections';

export function ServiceSearch({
  action,
  label,
  placeholder,
  button,
  defaultValue,
  id = 'service-search',
}: {
  /** `/services` in the page's language. */
  action: string;
  label: string;
  placeholder: string;
  button: string;
  defaultValue?: string;
  id?: string;
}) {
  return (
    <form data-ds action={action} method="get" role="search" className="flex w-full gap-2">
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      <span className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-control border border-border-strong bg-surface px-4 focus-within:ring-3 focus-within:ring-focus-ring">
        <Search className="size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
        <input
          id={id}
          name="q"
          type="search"
          maxLength={SERVICE_QUERY_MAX}
          defaultValue={defaultValue}
          placeholder={placeholder}
          className="min-w-0 flex-1 bg-transparent py-2 text-base text-ink outline-none placeholder:text-ink-subtle sm:text-sm"
        />
      </span>
      <button type="submit" className={cta('brand')}>
        {button}
      </button>
    </form>
  );
}
