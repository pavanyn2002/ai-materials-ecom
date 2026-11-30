// A client board as its client sees it (docs/design/client-boards.md C2, C4): each thing's picture,
// title, brand, spec and quantity, and a price only as the designer's mode allows; for the verified
// client, a form per thing to approve or reject it with a comment. The page owns the data. In
// the site's look (TF-UI-40): its own `data-ds` root; an answer is a word, its colour repeats it.
import { Badge } from '@brand/site-ui';
import { decideClientBoard } from '../../app/actions/client-boards';
import { CONTROL, cta, FIELD } from '../ds/styles';
import { discoverBoards } from '../../i18n/messages/discover-boards';
import { requestLocale, serverT } from '../../i18n/server';
import {
  clientPriceText,
  itemLabel,
  MAX_COMMENT,
  type ClientItem,
  type Decision,
} from '../../lib/storefront/client-boards';
import { FORM_GRID, TILE, TILE_META, TILE_TITLE, TilePhoto, srOnly } from './shop-ds';

function DecideForm({
  token,
  item,
  decision,
}: {
  token: string;
  item: ClientItem;
  decision?: Decision;
}) {
  const t = serverT(discoverBoards);
  const label = itemLabel(item);
  return (
    <form action={decideClientBoard} className="mt-2 flex flex-col gap-3">
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="itemId" value={item.id} />
      {decision ? (
        <Badge
          tone={decision.decision === 'approved' ? 'success' : 'danger'}
          data-decision={decision.decision}
          className="self-start text-sm"
        >
          {t(decision.decision)}
        </Badge>
      ) : null}
      <label className={FIELD}>
        <span>{t.rich('comment', { item: label, hidden: srOnly })}</span>
        <textarea
          name="comment"
          rows={2}
          maxLength={MAX_COMMENT}
          defaultValue={decision?.comment ?? ''}
          className={CONTROL}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" name="decision" value="approved" className={cta('brand', 'md')}>
          {t.rich('approve', { item: label, hidden: srOnly })}
        </button>
        <button type="submit" name="decision" value="rejected" className={cta('outline', 'md')}>
          {t.rich('reject', { item: label, hidden: srOnly })}
        </button>
      </div>
    </form>
  );
}

/** The things on the board, in the designer's order; answerable only when `canDecide`. */
export function ClientBoardItems({
  token,
  name,
  items,
  decisions,
  canDecide,
}: {
  token: string;
  name: string;
  items: readonly ClientItem[];
  decisions: readonly Decision[];
  canDecide: boolean;
}) {
  const t = serverT(discoverBoards);
  const locale = requestLocale();
  const decided = new Map(decisions.map((d) => [d.itemId, d]));
  // C2: when the board shows prices, a thing without one says so; when it shows none, nothing does.
  const priced = items.some((i) => i.priceKind !== null);
  return (
    <ul data-ds className={FORM_GRID} aria-label={t('onBoard', { name })}>
      {items.map((item) => {
        const price = clientPriceText(item, locale);
        return (
          <li key={item.id} id={`item-${item.id}`} className={TILE}>
            <TilePhoto src={item.imageUrl ?? null} note={t('noPhoto')} />
            <h2 className={`${TILE_TITLE} text-base`}>{item.title}</h2>
            <p className={TILE_META}>
              {[item.brand, item.categoryName, item.sku].filter(Boolean).join(' · ')}
            </p>
            {item.spec ? (
              <p className="text-sm [overflow-wrap:anywhere] text-ink">{item.spec}</p>
            ) : null}
            {item.quantity !== null ? (
              <p className={TILE_META}>{t('quantity', { n: item.quantity })}</p>
            ) : null}
            {price ? (
              <p className="text-sm font-semibold [overflow-wrap:anywhere] text-ink tabular-nums">
                {price}
              </p>
            ) : priced ? (
              <p className={TILE_META}>{t('noPrice')}</p>
            ) : null}
            {canDecide ? (
              <DecideForm token={token} item={item} decision={decided.get(item.id)} />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
