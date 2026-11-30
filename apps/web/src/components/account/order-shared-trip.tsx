// A shop order's shared vehicle (docs/design/shared-transport.md S11, S13, S14; plan TD-24):
// the day, the vehicle, the freight as agreed, and each supplier's stop with its window, its
// share and where it stands; a cancelled stop says its share is refunded with its order. Left out
// when the order shares no vehicle.
import { accountFulfilment } from '../../i18n/messages/account-fulfilment';
import { requestLocale, serverT } from '../../i18n/server';
import { calendarDay, rupees } from '../../lib/account/format';
import { tripWords, type SharedTripView } from '../../lib/account/shared-transport';
import { Muted, Panel } from './ds';

export function OrderSharedTrip({ trip }: { trip: SharedTripView | null }) {
  if (!trip) return null;
  const t = serverT(accountFulfilment);
  const lines = tripWords(trip, rupees, calendarDay, requestLocale());
  return (
    <Panel id="shared-trip" title={t('tripTitle')}>
      {lines.map((line) => (
        <Muted key={line}>{line}</Muted>
      ))}
    </Panel>
  );
}
