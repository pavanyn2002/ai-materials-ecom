// An order's stop on a shared trip (docs/design/shared-transport.md S12, S14; plan TD-24): its
// place in the pickup order, its window, the day and the vehicle, and what to do now. Nothing of
// the other suppliers or the buyer's freight. Left out when the order shares no vehicle.
import { sharedTripLine, type SupplierTrip } from '../lib/shared-transport';
import { Done, Muted, NotDone, Panel } from './ds';

export function SharedTripPanel({ trip }: { trip: SupplierTrip | null }) {
  if (!trip) return null;
  const line = sharedTripLine(trip);
  return (
    <Panel id="shared-trip" title="Shared trip">
      {line.tone === 'problem' ? (
        <NotDone text={line.text} />
      ) : line.tone === 'done' ? (
        <Done text={line.text} />
      ) : (
        <Muted>{line.text}</Muted>
      )}
      <Muted>
        Your own handovers below are the proof for your order; the carrier books it under your name
        with the trip in its note.
      </Muted>
    </Panel>
  );
}
