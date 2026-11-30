// "For your client" on a designer's board (docs/design/client-boards.md §1): the margin and what
// the client sees of the prices (C2), each thing's trade and client unit price at the visitor's
// place, the client's answers with the price they saw (C4), the link's state with a way to stop it
// and to share again (C3), and putting the approved things in the cart (C5). The page owns the data.
// In the site's look (TF-UI-40): a panel with the prices in a table box;
// `data-slot="client-prices"` (the table) and `data-slot="client-link"` (the link's state) are
// their stable hooks.
import { cn } from '@brand/site-ui';
import {
  convertBoard,
  priceBoard,
  revokeBoardLink,
} from '../../app/account/(signed-in)/boards/actions';
import { day, moment, rupees } from '../../lib/account/format';
import {
  itemLabel,
  linkStateText,
  marginPercent,
  seenPriceText,
  SHOW_PRICES_OPTIONS,
  showPricesLabel,
  type BoardLink,
  type DesignerBoard,
} from '../../lib/storefront/client-boards';
import { tradeBoards } from '../../i18n/messages/trade-boards';
import { requestLocale, serverT } from '../../i18n/server';
import { CONTROL, cta, FIELD } from '../ds/styles';
import { LINK_BUTTON } from '../storefront/shop-ds';
import { Muted, Panel, TABLE, TableBox } from './ds';
import { ShareBoard } from './share-board';

/** A quiet line under a cell's main words. */
// i18n-ignore: class names
const DETAIL = 'text-ink-muted block text-xs font-normal [overflow-wrap:anywhere]';

function LinkState({ boardId, link }: { boardId: string; link: BoardLink }) {
  const t = serverT(tradeBoards);
  const live = link.state === 'live';
  return (
    <div
      data-slot="client-link"
      data-state={link.state}
      className={cn(
        'flex flex-col gap-1 border-l-4 pl-3 text-sm',
        live ? 'border-brand' : 'border-signal',
      )}
    >
      <p className="font-semibold text-ink">{linkStateText(link, requestLocale())}</p>
      {live ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-ink-muted">
          <li>
            {link.firstOpenedAt
              ? t('opened', { when: moment(link.firstOpenedAt) })
              : t('notOpened')}
          </li>
          <li>{t('worksUntil', { date: day(link.expiresAt) })}</li>
          {link.convertedAt ? <li>{t('converted', { when: moment(link.convertedAt) })}</li> : null}
        </ul>
      ) : null}
      {live ? (
        <form action={revokeBoardLink}>
          <input type="hidden" name="boardId" value={boardId} />
          <button type="submit" className={LINK_BUTTON}>
            {t('stopLink')}
          </button>
        </form>
      ) : null}
    </div>
  );
}

function PriceForm({ client }: { client: DesignerBoard }) {
  const t = serverT(tradeBoards);
  const locale = requestLocale();
  return (
    <form
      action={priceBoard}
      className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
    >
      <input type="hidden" name="boardId" value={client.board.id} />
      <label className={FIELD}>
        <span>{t('margin')}</span>
        <input
          name="margin"
          inputMode="decimal"
          maxLength={6}
          pattern="[0-9]{1,3}([.][0-9]{1,2})?"
          defaultValue={marginPercent(client.board.marginBps)}
          className={CONTROL}
        />
      </label>
      <label className={FIELD}>
        <span>{t('clientSees')}</span>
        <select name="showPrices" defaultValue={client.board.showPrices} className={CONTROL}>
          {SHOW_PRICES_OPTIONS.map((mode) => (
            <option key={mode} value={mode}>
              {showPricesLabel(mode, locale)}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className={cta('outline', 'md')}>
        {t('savePrices')}
      </button>
    </form>
  );
}

function PriceTable({ client }: { client: DesignerBoard }) {
  const t = serverT(tradeBoards);
  const locale = requestLocale();
  const answers = new Map(client.decisions.map((d) => [d.itemId, d]));
  return (
    <TableBox label={t('pricesCaption')}>
      <table data-slot="client-prices" className={TABLE.table}>
        <caption className={TABLE.caption}>{t('pricesCaption')}</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              {t('thing')}
            </th>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              {t('tradePrice')}
            </th>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              {t('clientPrice')}
            </th>
            <th scope="col" className={TABLE.th}>
              {t('yourClient')}
            </th>
          </tr>
        </thead>
        <tbody>
          {client.items.map((item) => {
            const answer = answers.get(item.id);
            const seen = answer ? seenPriceText(answer, locale) : null;
            return (
              <tr key={item.id}>
                <th scope="row" className={cn(TABLE.rowHead, 'min-w-40')}>
                  {itemLabel(item)}
                  <span className={DETAIL}>
                    {item.quantity === null
                      ? t('noQuantity')
                      : t('quantityOf', { n: item.quantity })}
                  </span>
                </th>
                <td className={cn(TABLE.td, TABLE.num)}>
                  {item.tradeUnitPaise === null ? t('noPrice') : rupees(item.tradeUnitPaise)}
                </td>
                <td className={cn(TABLE.td, TABLE.num)}>
                  {item.clientUnitPaise === null ? t('noPrice') : rupees(item.clientUnitPaise)}
                </td>
                <td data-answer={answer?.decision} className={cn(TABLE.td, 'min-w-40')}>
                  {answer ? t(answer.decision) : t('notAnswered')}
                  {answer?.comment ? <span className={DETAIL}>“{answer.comment}”</span> : null}
                  {seen ? <span className={DETAIL}>{t('saw', { price: seen })}</span> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableBox>
  );
}

export function ClientBoardPanel({ client, where }: { client: DesignerBoard; where: string }) {
  const t = serverT(tradeBoards);
  const boardId = client.board.id;
  const approved = client.decisions.filter((d) => d.decision === 'approved').length;
  return (
    <Panel
      id="for-client"
      title={t('forClient')}
      lede={client.buyerOrgId ? t('pricesTrade', { where }) : t('pricesList', { where })}
    >
      <PriceForm client={client} />
      <PriceTable client={client} />
      {client.link ? <LinkState boardId={boardId} link={client.link} /> : null}
      <ShareBoard boardId={boardId} live={client.link?.state === 'live'} />
      {approved > 0 ? (
        <form action={convertBoard} className="flex flex-col items-start gap-2">
          <input type="hidden" name="boardId" value={boardId} />
          <button type="submit" className={cta('signal', 'md')}>
            {t('convert')}
          </button>
          <Muted>{t('convertHint', { n: approved })}</Muted>
        </form>
      ) : null}
    </Panel>
  );
}
