// The in-app notification centre (docs/design/communications.md §7.1, TP-17): a person's own
// notifications for one app from the last 180 days, newest first, each with a one-line title and
// the screen it opens; how many are unread; opening one, and marking one or all of them read. Every
// query names the caller, so no one reads or changes anyone else's.
import { MessageContent, type AppDomains } from '@platform/contracts';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { compileTemplate } from '@platform/templating';
import { and, count, desc, eq, gte, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { textNow, type LiveText } from './brand';
import { notifications, type NotificationApp } from './db/schema';
import { originOf } from './push-devices';
import { templateIn } from './read-model';
import { shippedCommsSettings, type CommsSettings } from './settings';
import { fillSettings, type PublicSettings } from './template-settings';

/** The apps a link can open, in the order `AppDomains` names them. */
export const NOTIFICATION_APPS = [
  'web',
  'pro',
  'seller',
  'ops',
] as const satisfies readonly NotificationApp[];
/** The apps with an inbox: the ones people sign in to (Ops is staff's). */
export const INBOX_APPS = ['web', 'pro', 'seller'] as const;
export type InboxApp = (typeof INBOX_APPS)[number];

/** The most one page lists (the default is 20). */
export const MAX_PAGE = 50;

/**
 * How long a notification stays in the in-app list (D N7's safe default), as shipped: the register's
 * `comms.inbox.shown_days` says it now (TF-10). The row itself is kept for the compliance year
 * (§2); older ones are only no longer shown, counted or marked.
 */
export const INBOX_DAYS = 180;
const DAY_MS = 24 * 60 * 60_000;

type Row = typeof notifications.$inferSelect;

/**
 * The app whose domain a link is on; null without a link, without the domains, or for an origin
 * that is not one of the brand's (communications.md §11: links only on the brand's own domains).
 */
export function linkAppOf(link: unknown, domains: AppDomains | undefined): NotificationApp | null {
  if (typeof link !== 'string' || link === '' || !domains) return null;
  const origin = originOf(link);
  if (!origin) return null;
  return NOTIFICATION_APPS.find((app) => originOf(domains[app]) === origin) ?? null;
}

export interface InAppLink {
  app: NotificationApp;
  /** The path on that app, with its query: what the app itself links to. */
  path: string;
  /** The whole URL, for a link to another of the brand's apps. */
  url: string;
}

/** Where a notification opens, from its `link` variable; none once the variables are purged. */
export function inAppLink(
  payload: Record<string, unknown> | null,
  domains: AppDomains | undefined,
): InAppLink | null {
  const link = payload?.['link'];
  const app = linkAppOf(link, domains);
  if (!app) return null;
  const url = new URL(link as string);
  // A path that starts `//` would leave the app when it redirects to it: one slash, always.
  const pathname = url.pathname.replace(/^\/{2,}/, '/');
  return { app, path: `${pathname}${url.search}${url.hash}`, url: url.href };
}

/**
 * A notification's one-line title from its template: the email's subject, else the text message
 * (or the push body). Only that line is rendered, with any setting the message names filled from
 * the public values as a send fills them: rendering the whole email failed whenever its body named
 * a setting (`project.requested`), and the item showed the inbox's generic "A notification".
 * Throws when the line itself cannot render.
 */
export function inboxTitle(
  content: MessageContent,
  variables: Record<string, unknown>,
  settings?: PublicSettings,
): string | null {
  const { email, sms, push } = content.channels;
  const line = email ? email.subject : (sms ?? push)?.body;
  if (line === undefined) return null;
  const filled = fillSettings(content, variables, settings);
  return compileTemplate(line, { escape: 'none' })(filled.ok ? filled.variables : variables);
}

export interface InAppItem {
  id: string;
  templateKey: string;
  category: string;
  title: string | null;
  link: InAppLink | null;
  status: string;
  createdAt: Date;
  readAt: Date | null;
}

export function createNotificationCentre(deps: {
  db: Db;
  clock: Clock;
  /** The product's name for `{{brand.name}}`, read at each list (R2-75). */
  brandName: LiveText;
  /** This environment's app domains; without them no item has a link. */
  domains?: AppDomains | undefined;
  /** core-api's register: `comms.inbox.shown_days` (the shipped INBOX_DAYS without it). */
  settings?: CommsSettings | undefined;
  /** The public settings a title may name (`{{settings.<key>}}`), as sends read them. */
  publicSettings?: PublicSettings | undefined;
}) {
  const { db, clock } = deps;
  const settings = deps.settings ?? shippedCommsSettings;

  /** The start of the listed window: `comms.inbox.shown_days` back from now. */
  const since = async () =>
    new Date(clock.now().getTime() - (await settings.number('comms.inbox.shown_days')) * DAY_MS);

  /**
   * The caller's own rows since `from`; with an app, that app's and those with no app (no link).
   */
  const mine = (userId: string, from: Date, app?: InboxApp) =>
    and(
      eq(notifications.recipientUserId, userId),
      gte(notifications.createdAt, from),
      app ? or(eq(notifications.app, app), isNull(notifications.app)) : undefined,
    );

  /** Read now, or when it was first read: opening one again keeps the first time. */
  const readNow = () =>
    sql`coalesce(${notifications.readAt}, ${clock.now().toISOString()}::timestamptz)`;

  /** One of the caller's own, by id. */
  const oneOfMine = (userId: string, id: string) =>
    and(eq(notifications.id, id), eq(notifications.recipientUserId, userId));

  /**
   * A one-line title from the template in the page's language (its English one without a
   * translation), as `inboxTitle` reads it; null once the variables are purged, or if it cannot
   * render.
   */
  async function titleOf(
    row: Row,
    template: Awaited<ReturnType<typeof templateIn>>,
  ): Promise<string | null> {
    if (!template || !row.payload) return null;
    try {
      const content = MessageContent.parse(template.content);
      const variables = { ...row.payload, brand: { name: textNow(deps.brandName) } };
      return inboxTitle(content, variables, deps.publicSettings);
    } catch {
      // One template that no longer renders never takes the list down.
      return null;
    }
  }

  return {
    /**
     * Newest first. `before` and `beforeId` (the last item's `createdAt` and `id`) page back; the
     * id breaks ties, since one event can notify a person several times at the same instant.
     */
    async list(
      userId: string,
      query: {
        app?: InboxApp | undefined;
        before?: Date | undefined;
        beforeId?: string | undefined;
        /** The language the app shows the page in, for the titles. */
        locale?: string | undefined;
        limit: number;
      },
    ): Promise<InAppItem[]> {
      const { before, beforeId } = query;
      const rows = await db
        .select()
        .from(notifications)
        .where(
          and(
            mine(userId, await since(), query.app),
            before && beforeId
              ? or(
                  lt(notifications.createdAt, before),
                  and(eq(notifications.createdAt, before), lt(notifications.id, beforeId)),
                )
              : before
                ? lt(notifications.createdAt, before)
                : undefined,
          ),
        )
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(Math.min(query.limit, MAX_PAGE));
      // A page shows a few templates many times: each is read once.
      const templates = new Map<string, ReturnType<typeof templateIn>>();
      const templateOf = (key: string) => {
        let found = templates.get(key);
        if (!found) {
          found = templateIn(db, key, query.locale);
          templates.set(key, found);
        }
        return found;
      };
      return Promise.all(
        rows.map(async (row) => ({
          id: row.id,
          templateKey: row.templateKey,
          category: row.category,
          title: row.payload ? await titleOf(row, await templateOf(row.templateKey)) : null,
          link: inAppLink(row.payload, deps.domains),
          status: row.status,
          createdAt: row.createdAt,
          readAt: row.readAt,
        })),
      );
    },

    /** How many of the caller's notifications for this app are unread. */
    async unreadCount(userId: string, app?: InboxApp): Promise<number> {
      const [row] = await db
        .select({ n: count() })
        .from(notifications)
        .where(and(mine(userId, await since(), app), isNull(notifications.readAt)));
      return row?.n ?? 0;
    },

    /**
     * Marks one read, whatever its app, keeping the first time it was read; false when there is
     * none of the caller's by that id.
     */
    async markRead(userId: string, id: string): Promise<boolean> {
      const [row] = await db
        .update(notifications)
        .set({ readAt: readNow() })
        .where(oneOfMine(userId, id))
        .returning({ id: notifications.id });
      return row !== undefined;
    },

    /**
     * Opens one: marks it read as `markRead` does, and says where it opens (null without a link);
     * undefined when there is none of the caller's by that id.
     */
    async open(userId: string, id: string): Promise<{ link: InAppLink | null } | undefined> {
      const [row] = await db
        .update(notifications)
        .set({ readAt: readNow() })
        .where(oneOfMine(userId, id))
        .returning({ payload: notifications.payload });
      return row ? { link: inAppLink(row.payload, deps.domains) } : undefined;
    },

    /**
     * Marks every unread one for this app read; with `upTo`, only those created by then, so one
     * that arrives while the page is open stays unread. Returns how many.
     */
    async markAllRead(
      userId: string,
      query: { app?: InboxApp | undefined; upTo?: Date | undefined },
    ): Promise<number> {
      const rows = await db
        .update(notifications)
        .set({ readAt: clock.now() })
        .where(
          and(
            mine(userId, await since(), query.app),
            isNull(notifications.readAt),
            query.upTo ? lte(notifications.createdAt, query.upTo) : undefined,
          ),
        )
        .returning({ id: notifications.id });
      return rows.length;
    },
  };
}

export type NotificationCentre = ReturnType<typeof createNotificationCentre>;
