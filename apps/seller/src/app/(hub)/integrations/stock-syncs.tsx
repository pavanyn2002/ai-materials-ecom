// Stock arriving from the seller's systems (offers.md §3.1, plan TD-08a/TD-08b): each connector
// (the seller API, Tally, the offer file, the counter's tablets) with its last clean run and its
// last failure with why. Read by members too: it is the shop's stock, not its keys. In the app's
// look (TF-UI-40): a titled part with the connectors in a table's box, states as badges.
import {
  CELL_MAIN,
  CELL_SUB,
  NotDone,
  SECTION_TITLE,
  StateBadge,
  TABLE,
  TableBox,
  cn,
} from '../../../components/ds';
import { moment } from '../../../lib/format';
import { CONNECTOR_LABELS, failureText, syncState } from '../../../lib/integrations';
import type { StockSyncView } from '../../../lib/types';

/** A titled part of the page, its heading's id the anchor. */
// i18n-ignore: class names
const SECTION = 'flex min-w-0 flex-col gap-3';

/** A run's time, or a muted word when there was none. */
function When({ at, none }: { at: string | null; none: string }) {
  return at ? <>{moment(at)}</> : <span className="text-ink-muted">{none}</span>;
}

function SyncsTable({ syncs }: { syncs: readonly StockSyncView[] }) {
  return (
    <TableBox label="Each connector’s last runs">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Each connector’s last runs</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Connector
            </th>
            <th scope="col" className={TABLE.th}>
              State
            </th>
            <th scope="col" className={TABLE.th}>
              Last clean run
            </th>
            <th scope="col" className={TABLE.th}>
              Last failure
            </th>
          </tr>
        </thead>
        <tbody>
          {syncs.map((sync) => {
            const state = syncState(sync);
            const why = failureText(sync.lastFailureCode);
            return (
              <tr key={sync.connector} data-slot="stock-sync" data-tone={state.tone}>
                <td className={TABLE.td}>
                  <span className={CELL_MAIN}>{CONNECTOR_LABELS[sync.connector]}</span>
                </td>
                <td className={TABLE.td}>
                  <StateBadge tone={state.tone}>{state.label}</StateBadge>
                </td>
                <td className={cn(TABLE.td, 'whitespace-nowrap')}>
                  <When at={sync.lastSuccessAt} none="Never" />
                </td>
                <td className={cn(TABLE.td, 'min-w-48')}>
                  <When at={sync.lastFailureAt} none="None" />
                  {sync.lastFailureAt && why ? <span className={CELL_SUB}>{why}</span> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableBox>
  );
}

export function StockSyncs({ syncs }: { syncs: readonly StockSyncView[] | null }) {
  return (
    <section className={SECTION} aria-labelledby="stock-syncs">
      <h2 id="stock-syncs" className={SECTION_TITLE}>
        Stock from your systems
      </h2>
      {syncs === null ? (
        <NotDone text="The last runs are unavailable for a moment; refresh to try again." />
      ) : (
        <SyncsTable syncs={syncs} />
      )}
    </section>
  );
}
