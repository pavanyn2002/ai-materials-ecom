// API keys (docs/design/seller-api.md §4.1, Q1–Q3): owners make keys for the seller's own systems,
// each with only what it may do; a key is shown once; rotating keeps the old key working for a day
// beside the new one; revoking stops it within a minute. Members see that the page is the owners'.
// In the app's look (TF-UI-40): the head with the integrations' switch, the form in a surface, the
// keys in a table's box. Everyone sees how stock last arrived from each connector (offers.md §3.1,
// TD-08b).
import type { Metadata } from 'next';
import {
  CELL_MAIN,
  CELL_SUB,
  CODE,
  Done,
  HubHead,
  NotDone,
  Page,
  SECTION_TITLE,
  StateBadge,
  TABLE,
  TableBox,
  cn,
  hubCta,
} from '../../../../components/ds';
import { stockSyncs } from '../../../../lib/api';
import { env } from '../../../../lib/config';
import { day, moment } from '../../../../lib/format';
import { KEY_STATES, scopeLabel } from '../../../../lib/integrations';
import { errorText, noticeText } from '../../../../lib/messages';
import { identity, requireSeller } from '../../../../lib/session';
import { IntegrationsNav, OwnersOnly } from '../integrations-nav';
import { StockSyncs } from '../stock-syncs';
import { revokeKey } from './actions';
import { NewKey, RotateKey } from './key-forms';

/** A titled part of the page, its heading's id the anchor. */
// i18n-ignore: class names
const SECTION = 'flex min-w-0 flex-col gap-3';

export const metadata: Metadata = { title: 'API keys' };

type Search = Promise<Record<string, string | undefined>>;
type Seller = Awaited<ReturnType<typeof requireSeller>>;

/** The business's keys; null when Identity does not answer. */
const listKeys = (seller: Seller) =>
  identity(seller.token)
    .GET('/v1/orgs/{orgId}/api-keys', { params: { path: { orgId: seller.org.id } } })
    .then((r) => r.data?.keys ?? null)
    .catch(() => null);

export default async function ApiKeysPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/integrations/api-keys');
  const [keys, syncs] = await Promise.all([
    seller.isOwner ? listKeys(seller) : [],
    stockSyncs(seller),
  ]);
  const base = `${env().CORE_API_URL.replace(/\/$/, '')}/seller-api/v1`;
  return (
    <Page>
      <HubHead
        title="API keys"
        lede="Connect your own ERP or shop system: read your offers and orders, set stock and prices, accept orders. Each key acts for this business only, with only what you tick."
      >
        <IntegrationsNav current="/integrations/api-keys" />
      </HubHead>
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      <StockSyncs syncs={syncs} />
      {!seller.isOwner ? (
        <OwnersOnly />
      ) : keys === null ? (
        <NotDone text="Your keys are unavailable for a moment; refresh to try again." />
      ) : (
        <>
          <section className={SECTION} aria-labelledby="new-key">
            <h2 id="new-key" className={SECTION_TITLE}>
              Make a key
            </h2>
            <NewKey orgId={seller.org.id} />
            <p className={CELL_SUB}>
              Send it as <code className={CODE}>Authorization: Bearer &lt;key&gt;</code> to{' '}
              <code className={CODE}>{base}</code>, for example{' '}
              <code className={CODE}>GET {base}/offers</code>. Up to 300 calls a minute per key.
            </p>
          </section>
          <section className={SECTION} aria-labelledby="your-keys">
            <h2 id="your-keys" className={SECTION_TITLE}>
              Your keys <span className="font-normal text-ink-muted">({keys.length})</span>
            </h2>
            {keys.length === 0 ? (
              <p className="text-sm text-ink-muted">No keys yet.</p>
            ) : (
              <KeysTable keys={keys} orgId={seller.org.id} />
            )}
          </section>
        </>
      )}
    </Page>
  );
}

type Key = NonNullable<Awaited<ReturnType<typeof listKeys>>>[number];

/** The keys, each with its scopes, state, last use, and its rotate and revoke. */
function KeysTable({ keys, orgId }: { keys: readonly Key[]; orgId: string }) {
  return (
    <TableBox label="Your API keys">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Your API keys</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Key
            </th>
            <th scope="col" className={TABLE.th}>
              May
            </th>
            <th scope="col" className={TABLE.th}>
              State
            </th>
            <th scope="col" className={TABLE.th}>
              Last used
            </th>
            <th scope="col" className={TABLE.th}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => {
            const state = KEY_STATES[k.state] ?? { label: k.state, tone: 'muted' };
            const live = k.state === 'active' || k.state === 'ending';
            return (
              <tr key={k.id}>
                <td className={TABLE.td}>
                  <span className={CELL_MAIN}>{k.name}</span>
                  <span className={cn(CELL_SUB, 'font-mono break-all')}>{k.id}</span>
                </td>
                <td className={cn(TABLE.td, 'min-w-48')}>{k.scopes.map(scopeLabel).join(', ')}</td>
                <td className={TABLE.td}>
                  <StateBadge tone={state.tone}>{state.label}</StateBadge>
                  {k.state === 'ending' && k.expiresAt ? (
                    <span className={CELL_SUB}>Until {moment(k.expiresAt)}</span>
                  ) : null}
                </td>
                <td className={cn(TABLE.td, 'whitespace-nowrap')}>
                  {k.lastUsedAt ? (
                    moment(k.lastUsedAt)
                  ) : (
                    <span className="text-ink-muted">Never</span>
                  )}
                  <span className={CELL_SUB}>Made {day(k.createdAt)}</span>
                </td>
                <td className={TABLE.td}>
                  {live ? (
                    <div className="flex flex-wrap items-start gap-2">
                      {k.state === 'active' ? (
                        <RotateKey orgId={orgId} keyId={k.id} name={k.name} />
                      ) : null}
                      <form action={revokeKey}>
                        <input type="hidden" name="keyId" value={k.id} />
                        <button
                          type="submit"
                          className={hubCta('danger', 'sm')}
                          aria-label={`Revoke ${k.name}`}
                        >
                          Revoke
                        </button>
                      </form>
                    </div>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableBox>
  );
}
