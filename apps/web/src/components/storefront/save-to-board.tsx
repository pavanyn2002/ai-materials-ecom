// Saving to a moodboard from the product page (docs/design/storefront.md §9 Q3): a signed-in
// customer chooses one of their boards or makes one; a guest saves on this device, kept until they
// sign in (SF7). One server action either way, so it works without scripts. In the site's look
// (TF-UI-40): its own `data-ds` root, so it sits in the product page as that page is.
import Link from 'next/link';
import { saveToBoard } from '../../app/actions/storefront';
import { CONTROL, cta, FIELD, HINT, TEXT_LINK } from '../ds/styles';
import { discoverBoards } from '../../i18n/messages/discover-boards';
import { requestLocale, serverT } from '../../i18n/server';
import { boardNotice } from '../../lib/storefront/boards';

export interface BoardChoice {
  id: string;
  name: string;
  itemCount: number;
}

export function SaveToBoard({
  productId,
  productSlug,
  sku,
  returnTo,
  boards,
  notice,
}: {
  productId: string;
  productSlug: string;
  sku: string | null;
  returnTo: string;
  /** The customer's boards; null for a guest (or when they could not be read). */
  boards: readonly BoardChoice[] | null;
  notice: string | undefined;
}) {
  const t = serverT(discoverBoards);
  const words = boardNotice(notice, requestLocale());
  return (
    <section
      id="save"
      data-ds
      className="flex min-w-0 scroll-mt-24 flex-col gap-3"
      aria-labelledby="save-title"
    >
      <h2 id="save-title" className="sr-only">
        {t('saveTitle')}
      </h2>
      <form action={saveToBoard} className="flex min-w-0 flex-wrap items-end gap-3">
        <input type="hidden" name="productId" value={productId} />
        <input type="hidden" name="productSlug" value={productSlug} />
        <input type="hidden" name="sku" value={sku ?? ''} />
        <input type="hidden" name="returnTo" value={returnTo} />
        {boards && boards.length > 0 ? (
          <>
            <label className={`${FIELD} flex-[1_1_12rem]`}>
              <span>{t('board')}</span>
              <select name="boardId" defaultValue={boards[0]!.id} className={CONTROL}>
                {boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.itemCount})
                  </option>
                ))}
                <option value="new">{t('newBoardOption')}</option>
              </select>
            </label>
            <label className={`${FIELD} flex-[1_1_12rem]`}>
              <span>
                {t('newBoardName')} <span className={HINT}>{t('forNewBoard')}</span>
              </span>
              <input
                name="name"
                maxLength={60}
                placeholder={t('kitchenPlaceholder')}
                className={CONTROL}
              />
            </label>
          </>
        ) : (
          <input type="hidden" name="boardId" value={boards ? 'new' : 'guest'} />
        )}
        <button type="submit" className={cta('outline', 'md')}>
          {t('saveButton')}
        </button>
      </form>
      {words ? (
        <p className="text-sm text-ink" role="status">
          {words}{' '}
          <Link href={boards ? '/account/boards' : '/boards'} className={TEXT_LINK}>
            {t('seeBoard')}
          </Link>
        </p>
      ) : null}
    </section>
  );
}
