// The seller's readiness on the onboarding page (seller-hub.md §3.1, plan TD-08b): what is
// left with a link to where each is done, then what is checked, what it may sell and where it
// ships from. In the app's look (TF-UI-40): one panel, its four parts one column on a phone and
// two from `lg`; states as badges with their words.
import Link from 'next/link';
import {
  CELL_MAIN,
  CELL_SUB,
  CODE,
  Facts,
  Muted,
  NotDone,
  Panel,
  ROW_LINK,
  StateBadge,
  SUB_TITLE,
  cn,
} from './ds';
import {
  authorisationText,
  checkRows,
  missingHref,
  missingText,
  originState,
  originStockText,
} from '../lib/readiness';
import type { ReadinessView } from '../lib/types';

/** A list of the panel's lines, one under the other. */
// i18n-ignore: class names
const LINES = 'flex min-w-0 flex-col gap-2 text-sm';

/** The four parts: one column on a phone, two from `lg`. */
// i18n-ignore: class names
const PARTS = 'grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-2';

/** A thing left to do: a line in the seller's own colour (signal), and its link. */
// i18n-ignore: class names
const TODO = 'border-signal border-l-4 pl-3 [overflow-wrap:anywhere]';

/** A badge and its words on one line, wrapping on a phone. */
// i18n-ignore: class names
const BADGED = 'flex flex-wrap items-center gap-2';

/** A pickup address: its code and name, its badge on the right, its place and counts under. */
// i18n-ignore: class names
const ORIGIN =
  'border-border grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 border-b pb-2 last:border-b-0';

const UNLISTED = 'A category no longer listed';

/** Ready; something for the seller to do; or nothing, while Ops or the bank decide. */
const leftTitle = (view: ReadinessView) =>
  view.ready ? 'Ready to sell' : view.missing.length > 0 ? 'What is left' : 'With us';

function Missing({ view }: { view: ReadinessView }) {
  if (view.missing.length === 0) return <Muted>Nothing for you to do now.</Muted>;
  return (
    <ul data-slot="readiness-missing" className={LINES}>
      {view.missing.map((item) => (
        <li key={`${item.code}:${item.locationId ?? ''}`} className={TODO}>
          <Link href={missingHref(item)} className={ROW_LINK}>
            {missingText(item, view.origins)}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Checks({ view }: { view: ReadinessView }) {
  const rows = checkRows(view.party);
  if (rows.length === 0) return <Muted>Once your business details are saved.</Muted>;
  return (
    <Facts
      className="sm:grid-cols-1"
      items={rows.map((row) => ({
        key: row.label,
        label: row.label,
        value: (
          <span className={BADGED}>
            <StateBadge tone={row.state}>{row.badge}</StateBadge>
            {row.detail ? <span>{row.detail}</span> : null}
          </span>
        ),
      }))}
    />
  );
}

function Categories({ view }: { view: ReadinessView }) {
  const { approved, requested, refused } = view.categories;
  const names = (list: readonly { name: string | null }[]) =>
    list.map((c) => c.name ?? UNLISTED).join(', ');
  if (approved.length + requested.length + refused.length === 0) {
    return <Muted>None asked for yet.</Muted>;
  }
  return (
    <Facts
      className="sm:grid-cols-1"
      items={[
        ...(approved.length > 0
          ? [{ key: 'approved', label: 'Approved', value: names(approved) }]
          : []),
        ...(requested.length > 0
          ? [{ key: 'requested', label: 'With us', value: names(requested) }]
          : []),
        ...refused.map((c) => ({
          key: c.categoryId,
          label: c.status === 'revoked' ? 'Revoked' : 'Not approved',
          value: `${c.name ?? UNLISTED}${c.decisionNote ? `: ${c.decisionNote}` : ''}`,
        })),
      ]}
    />
  );
}

function Authorisations({ view }: { view: ReadinessView }) {
  if (view.authorisations.length === 0) return null;
  return (
    <>
      <h4 className={SUB_TITLE}>Brand authorisations</h4>
      <ul className={LINES}>
        {view.authorisations.map((a) => (
          <li key={`${a.brandId}:${a.role}`}>{authorisationText(a)}</li>
        ))}
      </ul>
    </>
  );
}

function Origins({ view }: { view: ReadinessView }) {
  if (view.origins.length === 0) return <Muted>No pickup address yet.</Muted>;
  return (
    <ul data-slot="readiness-origins" className={LINES}>
      {view.origins.map((origin) => {
        const state = originState(origin);
        const stock = originStockText(origin.stock);
        return (
          <li key={origin.locationId} className={ORIGIN}>
            <span className={CELL_MAIN}>
              <code className={CODE}>{origin.code}</code> {origin.name}
            </span>
            <StateBadge tone={state.state}>{state.label}</StateBadge>
            <span className={cn(CELL_SUB, 'col-span-2')}>
              {origin.city}, {origin.stateCode} {origin.pincode}
              {stock ? ` · ${stock}` : ''}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The readiness panel; a note in its place when core-api could not answer. */
export function Readiness({ view }: { view: ReadinessView | null }) {
  if (view === null) {
    return (
      <NotDone text="What is left to sell is unavailable for a moment; refresh to try again." />
    );
  }
  return (
    <Panel
      id="readiness"
      title="Where you stand"
      lede="What is left to sell on the storefront, what we have checked, and where you ship from."
    >
      <div className={PARTS}>
        <Panel id="readiness-left" level={3} tone="plain" title={leftTitle(view)}>
          <Missing view={view} />
        </Panel>
        <Panel id="readiness-checks" level={3} tone="plain" title="Checks">
          <Checks view={view} />
        </Panel>
        <Panel id="readiness-categories" level={3} tone="plain" title="Categories you may sell">
          <Categories view={view} />
          <Authorisations view={view} />
        </Panel>
        <Panel
          id="readiness-origins"
          level={3}
          tone="plain"
          title="Ships from"
          lede="A pickup address ships orders once it is open and names someone the carrier can ask for."
        >
          <Origins view={view} />
        </Panel>
      </div>
    </Panel>
  );
}
