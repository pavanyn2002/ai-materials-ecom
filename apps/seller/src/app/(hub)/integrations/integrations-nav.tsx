// The integration pages in Seller Hub (docs/design/seller-api.md §4): API keys, webhooks, Tally.
// In the app's look (TF-UI-40): the three as a view switch, and the members' note in a surface.
import { Surface, ViewSwitch } from '../../../components/ds';

const PAGES = [
  { href: '/integrations/api-keys', label: 'API keys' },
  { href: '/integrations/webhooks', label: 'Webhooks' },
  { href: '/integrations/tally', label: 'Tally' },
] as const;

export function IntegrationsNav({ current }: { current: (typeof PAGES)[number]['href'] }) {
  return (
    <ViewSwitch
      label="Integrations"
      views={PAGES.map((page) => ({
        href: page.href,
        label: page.label,
        current: page.href === current,
      }))}
    />
  );
}

/** For members: these pages are the owners'. */
export function OwnersOnly() {
  return (
    <Surface>
      <p className="text-sm text-ink">
        Only the business’s owners connect its systems: API keys, webhooks and Tally. Ask an owner.
      </p>
    </Surface>
  );
}
