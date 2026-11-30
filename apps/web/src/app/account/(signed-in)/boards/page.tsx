// The customer's moodboards (docs/design/storefront.md §4, §9 Q3): each board with its first
// pictures, a form to make another (empty, or from a room template: client-boards.md C6), and the
// guest board's move when sign-in could not do it (SF7). In the site's look (TF-UI-40).
import type { Metadata } from 'next';
import Link from 'next/link';
import { moveGuestBoard } from '../../../actions/storefront';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  Muted,
  Notice,
  Panel,
} from '../../../../components/account/ds';
import { CONTROL, cta, FIELD } from '../../../../components/ds/styles';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { param, type Search } from '../../../../lib/site';
import { boardNotice, MAX_BOARD_NAME } from '../../../../lib/storefront/boards';
import { clientBoardNotice } from '../../../../lib/storefront/client-boards';
import { guestBoard } from '../../../../lib/storefront/data';
import { createBoard } from './actions';
import { tradeBoards } from '../../../../i18n/messages/trade-boards';
import { getLocale, getT } from '../../../../i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeBoards);
  return { title: t('listMetaTitle') };
}

/** A form's fields side by side on a wide screen, its button at their foot. */
// i18n-ignore: class names
const BOARD_FORM = 'grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]';

/** Each board: its first pictures, its name and how many things are on it; one link. */
function BoardCards({
  label,
  boards,
  things,
}: {
  label: string;
  boards: readonly { id: string; name: string; itemCount: number; covers: readonly string[] }[];
  things: (n: number) => string;
}) {
  return (
    <ul data-ds aria-label={label} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {boards.map((board) => (
        <li key={board.id} className="min-w-0">
          <Link
            href={`/account/boards/${board.id}`}
            className="flex h-full flex-col gap-3 rounded-container border border-border bg-surface p-3 shadow-xs outline-none hover:border-border-strong hover:shadow-sm focus-visible:ring-3 focus-visible:ring-focus-ring"
          >
            <span
              className="grid min-h-16 grid-cols-4 gap-0.5 overflow-hidden rounded-xl bg-surface-sunken"
              aria-hidden="true"
            >
              {board.covers.map((cover) => (
                <img
                  key={cover}
                  src={cover}
                  alt=""
                  width={80}
                  height={100}
                  loading="lazy"
                  className="aspect-4/5 w-full object-cover"
                />
              ))}
            </span>
            <span className="px-1 font-heading text-lg leading-snug font-semibold [overflow-wrap:anywhere] text-ink">
              {board.name}
            </span>
            <span className="px-1 text-sm text-ink-muted">{things(board.itemCount)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default async function BoardsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [locale, t] = await Promise.all([getLocale(), getT(tradeBoards)]);
  const customer = await requireCustomer('/account/boards');
  const api = coreApi(customer.token);
  const [{ data }, templates, guest, query] = await Promise.all([
    api.GET('/v1/me/boards'),
    // Templates are an extra; without them the empty board is still offered.
    api
      .GET('/v1/board-templates')
      .then((r) => r.data?.boardTemplates ?? [])
      .catch(() => []),
    guestBoard(),
    searchParams,
  ]);
  const code = param(query, 'board');
  const notice = boardNotice(code, locale) ?? clientBoardNotice(code, locale);
  const boards = data?.boards ?? [];
  const waiting = guest?.items.length ?? 0;
  return (
    <AccountPage>
      <AccountHead eyebrow={t('eyebrow')} title={t('listTitle')}>
        <Link href="/products" className={cta('brand', 'md')}>
          {t('browse')}
        </Link>
      </AccountHead>
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {waiting > 0 ? (
        <Panel id="guest" tone="raised" title={t('guestTitle')}>
          <Muted>{t('guestText', { n: waiting })}</Muted>
          <form action={moveGuestBoard}>
            <button type="submit" className={cta('brand', 'md')}>
              {t('guestMove', { n: waiting })}
            </button>
          </form>
        </Panel>
      ) : null}
      {!data ? (
        <Notice tone="danger">{t('loadFailed')}</Notice>
      ) : boards.length === 0 ? (
        <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
      ) : (
        <BoardCards label={t('boardsLabel')} boards={boards} things={(n) => t('things', { n })} />
      )}
      <Panel id="new-board" title={t('newTitle')}>
        <form action={createBoard} className={BOARD_FORM}>
          <label className={FIELD}>
            <span>{t('name')}</span>
            <input
              name="name"
              required
              maxLength={MAX_BOARD_NAME}
              placeholder={t('namePlaceholder')}
              className={CONTROL}
            />
          </label>
          <button type="submit" className={cta('outline', 'md')}>
            {t('make')}
          </button>
        </form>
      </Panel>
      {templates.length > 0 ? (
        <Panel id="template-board" title={t('templateTitle')} lede={t('templateText')}>
          <form action={createBoard} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
            <label className={FIELD}>
              <span>{t('room')}</span>
              <select name="templateKey" required className={CONTROL}>
                {templates.map((template) => (
                  <option key={template.key} value={template.key}>
                    {t('templateOption', { name: template.name, n: template.items.length })}
                  </option>
                ))}
              </select>
            </label>
            {/* Named apart from the empty board's form above, so each field and button is found. */}
            <label className={FIELD}>
              <span>{t('newName')}</span>
              <input
                name="name"
                required
                maxLength={MAX_BOARD_NAME}
                placeholder={t('newNamePlaceholder')}
                className={CONTROL}
              />
            </label>
            <button type="submit" className={`${cta('outline', 'md')} justify-self-start`}>
              {t('startTemplate')}
            </button>
          </form>
        </Panel>
      ) : null}
    </AccountPage>
  );
}
