// The in-app notification centre (docs/design/communications.md §7.1, TP-17): the signed-in
// person's notifications for one app from Comms, newest first and a page at a time, the unread ones
// marked in words; one with a link opens through the page's server action (which marks it read and
// goes where Comms says), one without can be marked read, and all can be marked read at once. Also
// the unread count the apps' frames show beside their link to it, and the plain rules the pages
// share. No hooks: it renders on the server, and each form posts to a server action.
import type { ReactNode } from 'react';
import { formatMessage } from '../i18n/format';
import { cx } from './class-names';

/** The inbox's words, English by default; apps pass their language's (R3-02, i18n.md). */
export const INBOX_TEXT = {
  listLabel: 'Your notifications',
  empty: 'Nothing here yet. Messages about your work show here as they arrive.',
  emptyOlder: 'No older notifications.',
  untitled: 'A notification',
  unread: 'New',
  otherApp: 'Opens in {app}',
  markRead: 'Mark as read',
  markReadLabel: 'Mark “{title}” as read',
  markAll: 'Mark all as read',
  pagesLabel: 'More notifications',
  older: 'Older notifications',
  newest: 'Back to the newest',
  unreadCount: '{n} unread',
};
export type InboxText = typeof INBOX_TEXT;

/** The apps with an inbox (Ops is staff's, and has none). */
export type InboxApp = 'web' | 'pro' | 'seller';
/** The apps a notification's link can open. */
export type InboxLinkApp = InboxApp | 'ops';

export interface InboxLink {
  app: InboxLinkApp;
  /** The path on that app, with its query. */
  path: string;
  /** The whole URL, on the brand's own domain for that app. */
  url: string;
}

export interface InboxItem {
  id: string;
  /** Null once Comms has purged its variables (90 days). */
  title: string | null;
  link: InboxLink | null;
  createdAt: string;
  readAt: string | null;
}

type Action = (form: FormData) => void | Promise<void>;

export interface NotificationInboxProps {
  items: readonly InboxItem[];
  /** The app showing it: a link to another app says which one it opens in. */
  app: InboxApp;
  /** The apps' names as the brand calls them. */
  appNames: Record<InboxLinkApp, string>;
  /** Opens the notification whose id the form posts as `notificationId`. */
  open: Action;
  /** Marks the notification whose id the form posts as `notificationId` read. */
  markRead: Action;
  /** Marks every unread one read, up to the time the form posts as `upTo`. */
  markAllRead: Action;
  /** How many are unread in the whole inbox, not just this page. */
  unread: number;
  /** When the page was shown (ISO): "mark all" leaves anything newer unread. */
  shownAt: string;
  /** The next page back, when there is one. */
  olderHref?: string | null | undefined;
  /** The first page, on any later one. */
  newestHref?: string | null | undefined;
  /** The words in the page's language (`{app}`, `{title}`, `{n}`); dates stay en-IN. */
  text?: Partial<InboxText> | undefined;
}

const WHEN = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Asia/Kolkata',
});

const hidden = (name: string, value: string) => <input type="hidden" name={name} value={value} />;

function Item({
  item,
  props,
  words,
}: {
  item: InboxItem;
  props: NotificationInboxProps;
  words: InboxText;
}) {
  const title = item.title ?? words.untitled;
  const isUnread = item.readAt === null;
  const elsewhere = item.link && item.link.app !== props.app ? item.link.app : null;
  return (
    <li className={cx('ui-inbox__item', isUnread && 'ui-inbox__item--unread')}>
      <div className="ui-inbox__body">
        {item.link ? (
          <form action={props.open}>
            {hidden('notificationId', item.id)}
            <button type="submit" className="ui-inbox__open">
              {title}
            </button>
          </form>
        ) : (
          <p className="ui-inbox__title">{title}</p>
        )}
        <p className="ui-inbox__meta">
          {isUnread ? <span className="ui-badge ui-badge--info">{words.unread}</span> : null}
          <time dateTime={item.createdAt}>{WHEN.format(new Date(item.createdAt))}</time>
          {elsewhere ? (
            <span>{formatMessage('en', words.otherApp, { app: props.appNames[elsewhere] })}</span>
          ) : null}
        </p>
      </div>
      {!item.link && isUnread ? (
        <form action={props.markRead}>
          {hidden('notificationId', item.id)}
          <button
            type="submit"
            className="ui-button ui-button--ghost ui-button--sm"
            aria-label={formatMessage('en', words.markReadLabel, { title })}
          >
            {words.markRead}
          </button>
        </form>
      ) : null}
    </li>
  );
}

export function NotificationInbox(props: NotificationInboxProps) {
  const words = { ...INBOX_TEXT, ...props.text };
  const { items, olderHref, newestHref } = props;
  const pages: ReactNode[] = [];
  if (newestHref) {
    pages.push(
      <a key="newest" href={newestHref}>
        {words.newest}
      </a>,
    );
  }
  if (olderHref) {
    pages.push(
      <a key="older" href={olderHref} rel="next">
        {words.older}
      </a>,
    );
  }
  return (
    <div className="ui-inbox">
      {props.unread > 0 ? (
        <form action={props.markAllRead} className="ui-inbox__all">
          {hidden('upTo', props.shownAt)}
          <button type="submit" className="ui-button ui-button--secondary ui-button--sm">
            {words.markAll}
          </button>
        </form>
      ) : null}
      {items.length === 0 ? (
        <p className="ui-inbox__empty">{newestHref ? words.emptyOlder : words.empty}</p>
      ) : (
        <ul className="ui-inbox__list" aria-label={words.listLabel}>
          {items.map((item) => (
            <Item key={item.id} item={item} props={props} words={words} />
          ))}
        </ul>
      )}
      {pages.length > 0 ? (
        <nav className="ui-inbox__pages" aria-label={words.pagesLabel}>
          {pages}
        </nav>
      ) : null}
    </div>
  );
}

/** The most the badge shows in figures; more reads as "99+". */
export const UNREAD_SHOWN_MAX = 99;

/**
 * The unread count beside an app's link to its inbox: the figure for the eye, the words for screen
 * readers; nothing when none is unread.
 */
export function UnreadBadge({
  count,
  text,
}: {
  count: number;
  text?: Partial<Pick<InboxText, 'unreadCount'>> | undefined;
}) {
  if (!Number.isInteger(count) || count <= 0) return null;
  const words = { ...INBOX_TEXT, ...text };
  return (
    <span className="ui-unread">
      <span aria-hidden="true">{count > UNREAD_SHOWN_MAX ? `${UNREAD_SHOWN_MAX}+` : count}</span>
      <span className="ui-visually-hidden">
        {formatMessage('en', words.unreadCount, { n: count })}
      </span>
    </span>
  );
}

// ---- The rules the three apps' pages and actions share ----------------------------------------

/** A notification's id as Comms makes them. */
export const NOTIFICATION_ID = /^ntf_[0-9A-HJKMNP-TV-Z]{26}$/;
/** The page size the apps ask Comms for. */
export const INBOX_PAGE = 20;

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/**
 * A time the page or a form carried, if it is a real one Comms will take; else undefined. A date
 * the calendar lacks (30 February) is refused, not rolled over.
 */
export function inboxTime(value: unknown): string | undefined {
  if (typeof value !== 'string' || !ISO_TIME.test(value)) return undefined;
  const at = new Date(value);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 19) === value.slice(0, 19)
    ? value
    : undefined;
}

/** The page's place in the list from its query: nothing unless both parts are well formed. */
export function inboxCursor(query: {
  before?: string | string[] | undefined;
  beforeId?: string | string[] | undefined;
}): { before?: string; beforeId?: string } {
  const before = inboxTime(query.before);
  const beforeId = typeof query.beforeId === 'string' ? query.beforeId : undefined;
  return before && beforeId && NOTIFICATION_ID.test(beforeId) ? { before, beforeId } : {};
}

/** The next page back from `items`, when the page was full; else null. */
export function olderInboxHref(path: string, items: readonly InboxItem[]): string | null {
  const last = items.at(-1);
  if (items.length < INBOX_PAGE || !last) return null;
  const query = new URLSearchParams({ before: last.createdAt, beforeId: last.id });
  return `${path}?${query.toString()}`;
}

/**
 * Where opening a notification goes from `app`: a path on this app, or the whole URL of another of
 * the brand's apps (Comms gives links on the brand's own domains only); null when there is none,
 * or for a path that would leave the app.
 */
export function inboxTarget(link: InboxLink | null | undefined, app: InboxApp): string | null {
  if (!link) return null;
  if (link.app === app) {
    return /^\/(?![/\\])/.test(link.path) && !link.path.includes('\\') ? link.path : null;
  }
  try {
    const url = new URL(link.url);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}
