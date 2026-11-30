// Shared transport (docs/design/shared-transport.md S2, S12, S14; plan TD-24): the supplier
// turns sharing on or off for itself. A buyer whose suppliers share vehicles may then choose one
// vehicle for their goods to one site, the freight shared by a rule shown to them first; each
// order stays the supplier's own (its booking, proof, refund and return), and its stop on the
// trip shows on the order. Who may change it is core-api's (`org:orders:manage`).
import type { Metadata } from 'next';
import {
  CHOICE_INPUT,
  CHOICE_PILL,
  Done,
  HINT,
  HubHead,
  Muted,
  NotDone,
  Page,
  Panel,
  hubCta,
} from '../../../components/ds';
import { errorText, noticeText } from '../../../lib/messages';
import { coreApi, requireSeller } from '../../../lib/session';
import { optInText } from '../../../lib/shared-transport';
import { saveSharedTransport } from './actions';

export const metadata: Metadata = { title: 'Shared transport' };

type Search = Promise<{ notice?: string; error?: string }>;

export default async function SharedTransportPage({ searchParams }: { searchParams: Search }) {
  const query = await searchParams;
  const seller = await requireSeller('/shared-transport');
  const { data } = await coreApi(seller.token).GET('/v1/orgs/{orgId}/shared-transport', {
    params: { path: { orgId: seller.org.id } },
  });
  return (
    <Page>
      <HubHead
        title="Shared transport"
        lede="A pilot: when a buyer orders from several suppliers in one city for one site, one vehicle may collect from each in turn. The buyer sees how the freight is shared before choosing it."
      />
      <Done text={noticeText(query.notice)} />
      <NotDone text={errorText(query.error)} />
      {data ? (
        <Panel id="shared-transport" title="Share vehicles">
          <Muted>{optInText(data)}</Muted>
          <p className={HINT}>
            Each order stays your own: its own booking, proof of handover, refund and return. On a
            shared trip you see your own stop, its pickup window and the day, never the other
            suppliers or the buyer’s freight.
          </p>
          <form action={saveSharedTransport} className="flex flex-col items-start gap-4">
            <input type="hidden" name="version" value={data.version} />
            <div className="flex flex-wrap gap-2">
              <label className={CHOICE_PILL}>
                <input
                  type="radio"
                  name="optedIn"
                  value="on"
                  defaultChecked={data.optedIn}
                  className={CHOICE_INPUT}
                />
                Share vehicles
              </label>
              <label className={CHOICE_PILL}>
                <input
                  type="radio"
                  name="optedIn"
                  value="off"
                  defaultChecked={!data.optedIn}
                  className={CHOICE_INPUT}
                />
                Do not share
              </label>
            </div>
            <button type="submit" className={hubCta('brand', 'md')}>
              Save
            </button>
          </form>
        </Panel>
      ) : (
        <NotDone text="Shared transport is unavailable for a moment; refresh to try again." />
      )}
    </Page>
  );
}
