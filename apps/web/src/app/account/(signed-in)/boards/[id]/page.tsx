// One moodboard (docs/design/storefront.md §4): the things on it as saved, each linking to its
// product page (the authority on whether it is still on sale) with its quantity and spec for a
// client, the board priced and shared for the client (client-boards.md §1), making a BOQ of it
// (boq.md §4), seeing its products in a room (room-visualiser.md §1), copying, renaming and
// deleting the board. Complete the look for its items streams in
// after the board (recommendations.md §1). In the site's look (TF-UI-40).
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { BoardBoqForm } from '../../../../../components/account/boq-view';
import { ClientBoardPanel } from '../../../../../components/account/client-board-panel';
import {
  AccountHead,
  AccountPage,
  Actions,
  EmptyState,
  Notice,
  Panel,
} from '../../../../../components/account/ds';
import { CONTROL, cta, FIELD, TEXT_LINK } from '../../../../../components/ds/styles';
import {
  FORM_GRID,
  LINK_BUTTON,
  TILE,
  TILE_META,
  TILE_TITLE,
  TilePhoto,
  srOnly,
} from '../../../../../components/storefront/shop-ds';
import { RecommendationRails } from '../../../../../components/storefront/recommendations';
import { VisualiserLauncher } from '../../../../../components/storefront/visualiser-launcher';
import { ownRoomOf } from '../../../../../lib/visualiser/own-room';
import { askedOf } from '../../../../../lib/visualiser/scene';
import { boqErrorText } from '../../../../../lib/account/boqs';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { param, type Search } from '../../../../../lib/site';
import { BOARD_ID, boardNotice, MAX_BOARD_NAME } from '../../../../../lib/storefront/boards';
import {
  boardBuyerNotice,
  boardBuyerText,
  clientBoardNotice,
  itemLabel,
  MAX_BOARD_QUANTITY,
  MAX_SPEC,
} from '../../../../../lib/storefront/client-boards';
import {
  myBoards,
  visitorPlace,
  visualiserRooms,
  visualiserTextures,
} from '../../../../../lib/storefront/data';
import { productPath } from '../../../../../lib/storefront/paths';
import { placeText } from '../../../../../lib/storefront/shared-carts';
import {
  deleteBoard,
  duplicateBoard,
  removeBoardItem,
  renameBoard,
  saveBoardItem,
} from '../actions';
import { tradeBoards } from '../../../../../i18n/messages/trade-boards';
import { getLocale, getT } from '../../../../../i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeBoards);
  return { title: t('boardMetaTitle') };
}

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Search> };

export default async function BoardPage({ params, searchParams }: Props) {
  const [{ id }, query, locale, t] = await Promise.all([
    params,
    searchParams,
    getLocale(),
    getT(tradeBoards),
  ]);
  if (!BOARD_ID.test(id)) notFound();
  const customer = await requireCustomer(`/account/boards/${id}`);
  const { place } = await visitorPlace();
  const api = coreApi(customer.token);
  // C2: priced for the visitor's place, as the link will be when shared from here (§9 Q5).
  const [{ data, response }, client] = await Promise.all([
    api.GET('/v1/me/boards/{boardId}', { params: { path: { boardId: id } } }),
    api
      .GET('/v1/me/boards/{boardId}/client', {
        params: {
          path: { boardId: id },
          query: { city: place.city, ...(place.pincode ? { pincode: place.pincode } : {}) },
        },
      })
      .then((r) => r.data ?? null)
      .catch(() => null),
  ]);
  if (response.status === 404) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!data) throw new Error(`board failed with HTTP ${response.status}`);
  // The visualiser's facts (room-visualiser.md §6): the rooms and the board's products' textures.
  // And the photos of their own rooms saved to this board (own-photo-visualiser.md R5).
  const [rooms, looks, boards, ownRooms] = await Promise.all([
    visualiserRooms(),
    visualiserTextures(data.items.map((i) => i.productSlug)),
    myBoards(customer.token)
      .then((all) => all ?? [])
      .catch(() => []),
    api
      .GET('/v1/me/rooms', { params: { query: { boardId: id } } })
      .then((r) => (r.data?.rooms ?? []).flatMap((room) => ownRoomOf(room) ?? []))
      .catch(() => []),
  ]);
  const code = param(query, 'board');
  const buyer = boardBuyerNotice(param(query, 'buyer'));
  const notice = [
    boardNotice(code, locale) ?? clientBoardNotice(code, locale),
    buyer && boardBuyerText(buyer, locale),
  ]
    .filter(Boolean)
    .join(' ');
  const problem = boqErrorText(param(query, 'error'), locale);
  return (
    <AccountPage>
      <AccountHead back={{ href: '/account/boards', label: t('listTitle') }} title={data.name} />
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      {data.items.length === 0 ? (
        <EmptyState title={t('nothingTitle')}>
          {t.rich('nothingText', {
            link: (chunks) => (
              <Link href="/products" className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </EmptyState>
      ) : (
        <ul data-ds className={FORM_GRID} aria-label={t('onBoard', { name: data.name })}>
          {data.items.map((item) => (
            <li key={item.id} className={TILE}>
              <Link
                href={productPath(item.productSlug, { sku: item.sku })}
                className="flex flex-col gap-2 rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-focus-ring"
              >
                <TilePhoto src={item.imageUrl ?? null} note={t('noPhoto')} />
                <span className={TILE_TITLE}>{item.title}</span>
                <span className={TILE_META}>
                  {[item.brand, item.categoryName, item.sku].filter(Boolean).join(' · ')}
                </span>
              </Link>
              {item.sku ? null : (
                <p className={TILE_META}>
                  {t.rich('toPrice', {
                    link: (chunks) => (
                      <Link href={productPath(item.productSlug)} className={TEXT_LINK}>
                        {chunks}
                      </Link>
                    ),
                  })}
                </p>
              )}
              <form action={saveBoardItem} className="mt-2 flex flex-col gap-3">
                <input type="hidden" name="boardId" value={data.id} />
                <input type="hidden" name="itemId" value={item.id} />
                <label className={FIELD}>
                  <span>{t.rich('quantity', { item: itemLabel(item), hidden: srOnly })}</span>
                  <input
                    name="quantity"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={String(MAX_BOARD_QUANTITY).length}
                    defaultValue={item.quantity ?? ''}
                    className={CONTROL}
                  />
                </label>
                <label className={FIELD}>
                  <span>{t.rich('spec', { item: itemLabel(item), hidden: srOnly })}</span>
                  <textarea
                    name="spec"
                    rows={2}
                    maxLength={MAX_SPEC}
                    placeholder={t('specPlaceholder')}
                    defaultValue={item.spec ?? ''}
                    className={CONTROL}
                  />
                </label>
                <button type="submit" className={`${cta('outline', 'md')} self-start`}>
                  {t.rich('save', { item: itemLabel(item), hidden: srOnly })}
                </button>
              </form>
              <form action={removeBoardItem}>
                <input type="hidden" name="boardId" value={data.id} />
                <input type="hidden" name="itemId" value={item.id} />
                <button type="submit" className={LINK_BUTTON}>
                  {t.rich('remove', { item: itemLabel(item), hidden: srOnly })}
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
      <VisualiserLauncher
        scenes={rooms}
        products={looks}
        current={null}
        asked={askedOf(data.items.map((i) => ({ slug: i.productSlug, sku: i.sku })))}
        boards={boards.map((b) => ({ id: b.id, name: b.name, itemCount: b.itemCount }))}
        returnTo={`/account/boards/${data.id}`}
        ownRooms={ownRooms}
      />
      {data.items.length === 0 ? null : client ? (
        <ClientBoardPanel client={client} where={placeText(place)} />
      ) : (
        <Notice tone="danger">{t('priceFailed')}</Notice>
      )}
      <Panel id="board-settings" title={t('settingsTitle')}>
        {data.items.length > 0 ? <BoardBoqForm board={data} attempt={randomUUID()} /> : null}
        <form
          action={renameBoard}
          className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"
        >
          <input type="hidden" name="boardId" value={data.id} />
          <label className={FIELD}>
            <span>{t('name')}</span>
            <input
              name="name"
              required
              maxLength={MAX_BOARD_NAME}
              defaultValue={data.name}
              className={CONTROL}
            />
          </label>
          <button type="submit" className={cta('outline', 'md')}>
            {t('rename')}
          </button>
        </form>
        <Actions>
          <form action={duplicateBoard}>
            <input type="hidden" name="boardId" value={data.id} />
            <button type="submit" className={cta('outline', 'md')}>
              {t('duplicate')}
            </button>
          </form>
          <form action={deleteBoard}>
            <input type="hidden" name="boardId" value={data.id} />
            <button type="submit" className={cta('danger', 'md')}>
              {t('delete')}
            </button>
          </form>
        </Actions>
      </Panel>
      {/* Last, so the rails arriving never move the board's own controls. */}
      <Suspense fallback={null}>
        <RecommendationRails productIds={data.items.map((i) => i.productId)} kinds={['look']} />
      </Suspense>
    </AccountPage>
  );
}
