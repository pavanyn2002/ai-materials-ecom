// The in-app notification centre (docs/design/communications.md §7.1, TP-17): each app lists the
// person's own notifications for it from the last 180 days, newest first and a page at a time, with
// a title and the screen each opens; counts the unread; opens one; marks one or all read. No one
// reads or changes another's.
import { TemplateVersionPublishedV1 } from '@platform/contracts';
import { newId } from '@platform/kernel';
import { consumeEvent } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { notifications, templateVersions } from '../src/db/schema';
import { createNotificationCentre, INBOX_DAYS, inAppLink, linkAppOf } from '../src/in-app';
import { shippedCommsSettings } from '../src/settings';
import { handleTemplateEvent } from '../src/read-model';
import { DOMAINS, startHarness, USER_2_ID, USER_ID, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await h.service.db.insert(templateVersions).values({
    templateKey: 'project.quote_received',
    version: 1,
    templateId: 'tpl_01M4T000000000000000000TPL',
    content: {
      category: 'transactional',
      channels: { email: { subject: 'A quote for {{project}}', body: '<p>Open it</p>' } },
    },
    variablesSchema: { type: 'object' },
    status: 'published',
    publishedAt: h.clock.now(),
  });
});

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const me = () => h.client('user-1');

/** One of `userId`'s notifications, `minutesAgo` before now, linking to `link` (none when null). */
async function seed(
  userId: string,
  over: {
    minutesAgo?: number;
    link?: string | null;
    readAt?: Date | null;
    project?: string;
  } = {},
) {
  const id = newId('ntf');
  const at = new Date(h.clock.now().getTime() - (over.minutesAgo ?? 0) * MINUTE);
  const link = over.link === undefined ? `${DOMAINS.web}/account/projects/prj_1/quotes` : over.link;
  await h.service.db.insert(notifications).values({
    id,
    recipientUserId: userId,
    recipientRef: userId,
    category: 'transactional',
    templateKey: 'project.quote_received',
    templateVersion: 1,
    payload: { project: over.project ?? 'Kitchen', ...(link ? { link } : {}) },
    dedupeKey: `evt-${id}`,
    status: 'dispatched',
    readAt: over.readAt ?? null,
    app: linkAppOf(link, DOMAINS),
    createdAt: at,
    updatedAt: at,
  });
  return id;
}

const list = (
  query: {
    app?: 'web' | 'pro' | 'seller';
    before?: string;
    beforeId?: string;
    locale?: string;
    limit?: number;
  } = {},
) =>
  me()
    .GET('/v1/me/notifications', { params: { query } })
    .then((r) => r.data?.notifications ?? []);
const unread = (app?: 'web' | 'pro' | 'seller') =>
  me()
    .GET('/v1/me/notifications/unread-count', { params: { query: app ? { app } : {} } })
    .then((r) => r.data?.unread);

describe('links', () => {
  it('names the app and path of a link on the brand’s domains, and nothing else', () => {
    expect(linkAppOf(`${DOMAINS.pro}/projects/prj_1`, DOMAINS)).toBe('pro');
    expect(linkAppOf(`${DOMAINS.seller}/orders/o_1`, DOMAINS)).toBe('seller');
    expect(linkAppOf('https://evil.example/account', DOMAINS)).toBeNull();
    expect(linkAppOf('not a url', DOMAINS)).toBeNull();
    expect(linkAppOf(undefined, DOMAINS)).toBeNull();
    expect(linkAppOf(`${DOMAINS.web}/x`, undefined)).toBeNull();
    expect(inAppLink({ link: `${DOMAINS.web}/account/jobs/qj_1?tab=money#pay` }, DOMAINS)).toEqual({
      app: 'web',
      path: '/account/jobs/qj_1?tab=money#pay',
      url: `${DOMAINS.web}/account/jobs/qj_1?tab=money#pay`,
    });
    expect(inAppLink({ link: 'https://evil.example/x' }, DOMAINS)).toBeNull();
    // A path that starts `//` would leave the app when redirected to: it keeps one slash.
    expect(inAppLink({ link: `${DOMAINS.web}//evil.example/x` }, DOMAINS)?.path).toBe(
      '/evil.example/x',
    );
    expect(inAppLink(null, DOMAINS)).toBeNull();
  });
});

describe('the list', () => {
  it('lists my own, newest first, with a title and where each opens', async () => {
    const older = await seed(USER_ID, { minutesAgo: 10, project: 'Bathroom' });
    const newer = await seed(USER_ID, { minutesAgo: 1 });
    await seed(USER_2_ID);
    const items = await list();
    expect(items.map((i) => i.id)).toEqual([newer, older]);
    expect(items[0]).toMatchObject({
      title: 'A quote for Kitchen',
      link: {
        app: 'web',
        path: '/account/projects/prj_1/quotes',
        url: `${DOMAINS.web}/account/projects/prj_1/quotes`,
      },
      readAt: null,
    });
    expect(items[1]?.title).toBe('A quote for Bathroom');
  });

  it('lists an app’s own and those with no link, and every app’s without one', async () => {
    const web = await seed(USER_ID, { minutesAgo: 3 });
    const pro = await seed(USER_ID, { minutesAgo: 2, link: `${DOMAINS.pro}/projects/prj_1` });
    const none = await seed(USER_ID, { minutesAgo: 1, link: null });
    expect((await list({ app: 'web' })).map((i) => i.id)).toEqual([none, web]);
    expect((await list({ app: 'pro' })).map((i) => i.id)).toEqual([none, pro]);
    expect((await list({ app: 'seller' })).map((i) => i.id)).toEqual([none]);
    expect((await list()).map((i) => i.id)).toEqual([none, pro, web]);
    expect((await list({ app: 'pro' }))[1]?.link).toMatchObject({
      app: 'pro',
      path: '/projects/prj_1',
    });
    expect((await list({ app: 'web' }))[0]?.link).toBeNull();
  });

  it('pages back from the last item’s time', async () => {
    const ids: string[] = [];
    for (let minutesAgo = 5; minutesAgo >= 1; minutesAgo -= 1) {
      ids.unshift(await seed(USER_ID, { minutesAgo }));
    }
    const first = await list({ limit: 2 });
    expect(first.map((i) => i.id)).toEqual(ids.slice(0, 2));
    const second = await list({ limit: 2, before: first[1]!.createdAt });
    expect(second.map((i) => i.id)).toEqual(ids.slice(2, 4));
    const last = await list({ limit: 2, before: second[1]!.createdAt });
    expect(last.map((i) => i.id)).toEqual(ids.slice(4));
    const tooMany = await me().GET('/v1/me/notifications', { params: { query: { limit: 51 } } });
    expect(tooMany.response.status).toBe(400);
  });

  it('pages through notifications made at the same instant without losing one', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) ids.push(await seed(USER_ID, { minutesAgo: 1 }));
    // One page of all five gives their order; two at a time must give the same.
    const newestFirst = (await list({ limit: 5 })).map((i) => i.id);
    expect([...newestFirst].sort()).toEqual([...ids].sort());
    const first = await list({ limit: 2 });
    expect(first.map((i) => i.id)).toEqual(newestFirst.slice(0, 2));
    const cursor = (page: typeof first) => ({
      before: page.at(-1)!.createdAt,
      beforeId: page.at(-1)!.id,
    });
    const second = await list({ limit: 2, ...cursor(first) });
    expect(second.map((i) => i.id)).toEqual(newestFirst.slice(2, 4));
    const last = await list({ limit: 2, ...cursor(second) });
    expect(last.map((i) => i.id)).toEqual(newestFirst.slice(4));
  });

  it(`shows, counts and marks only the last ${INBOX_DAYS} days`, async () => {
    const recent = await seed(USER_ID, { minutesAgo: (INBOX_DAYS * DAY) / MINUTE - 1 });
    const old = await seed(USER_ID, { minutesAgo: (INBOX_DAYS * DAY) / MINUTE + 1 });
    expect((await list()).map((i) => i.id)).toEqual([recent]);
    expect(await unread()).toBe(1);
    expect((await me().POST('/v1/me/notifications/read-all', { body: {} })).data).toEqual({
      marked: 1,
    });
    const [row] = await h.service.db.select().from(notifications).where(eq(notifications.id, old));
    expect(row?.readAt).toBeNull();
  });

  it('lists the days the register says (comms.inbox.shown_days, TF-10)', async () => {
    const centre = createNotificationCentre({
      db: h.service.db,
      clock: h.clock,
      brandName: 'Brand',
      domains: DOMAINS,
      settings: {
        ...shippedCommsSettings,
        number: async (key) =>
          key === 'comms.inbox.shown_days' ? 30 : shippedCommsSettings.number(key),
      },
    });
    const recent = await seed(USER_ID, { minutesAgo: (30 * DAY) / MINUTE - 1 });
    await seed(USER_ID, { minutesAgo: (30 * DAY) / MINUTE + 1 });
    expect((await centre.list(USER_ID, { limit: 20 })).map((i) => i.id)).toEqual([recent]);
    expect(await centre.unreadCount(USER_ID)).toBe(1);
    expect(await centre.markAllRead(USER_ID, {})).toBe(1);
  });

  it('titles each in the page’s language, else in English', async () => {
    await h.service.db.insert(templateVersions).values({
      templateKey: 'project.quote_received.hi',
      version: 1,
      templateId: 'tpl_01M4T00000000000000000TPLH',
      content: {
        category: 'transactional',
        channels: { email: { subject: '{{project}} के लिए कोटेशन', body: '<p>खोलें</p>' } },
      },
      variablesSchema: { type: 'object' },
      status: 'published',
      publishedAt: h.clock.now(),
    });
    await seed(USER_ID);
    expect((await list({ locale: 'hi' }))[0]?.title).toBe('Kitchen के लिए कोटेशन');
    expect((await list({ locale: 'kn' }))[0]?.title).toBe('A quote for Kitchen');
    expect((await list())[0]?.title).toBe('A quote for Kitchen');
  });

  it('keeps an item whose variables are purged, with no title and no link', async () => {
    const id = await seed(USER_ID);
    await h.service.db.update(notifications).set({ payload: null }).where(eq(notifications.id, id));
    expect(await list({ app: 'web' })).toEqual([
      expect.objectContaining({ id, title: null, link: null }),
    ]);
  });

  it('is for signed-in people only', async () => {
    const anonymous = await h.client().GET('/v1/me/notifications', { params: { query: {} } });
    expect(anonymous.response.status).toBe(401);
    const staff = await h.client('staff-support').GET('/v1/me/notifications/unread-count', {
      params: { query: {} },
    });
    expect(staff.response.status).toBe(403);
  });
});

describe('unread and read', () => {
  it('counts the unread for an app, and marks one read, only my own', async () => {
    const web = await seed(USER_ID, { minutesAgo: 3 });
    await seed(USER_ID, { minutesAgo: 2, link: `${DOMAINS.pro}/projects/prj_1` });
    await seed(USER_ID, { minutesAgo: 1, readAt: h.clock.now() });
    const theirs = await seed(USER_2_ID);
    expect(await unread('web')).toBe(1);
    expect(await unread('pro')).toBe(1);
    expect(await unread()).toBe(2);

    h.clock.advance(MINUTE);
    const read = await me().POST('/v1/me/notifications/{notificationId}/read', {
      params: { path: { notificationId: web } },
    });
    expect(read.response.status).toBe(204);
    expect(await unread('web')).toBe(0);
    expect((await list({ app: 'web' })).find((i) => i.id === web)?.readAt).toBe(
      h.clock.now().toISOString(),
    );

    // Another person's looks missing, and stays unread.
    const other = await me().POST('/v1/me/notifications/{notificationId}/read', {
      params: { path: { notificationId: theirs } },
    });
    expect(other.response.status).toBe(404);
    const [row] = await h.service.db
      .select()
      .from(notifications)
      .where(eq(notifications.id, theirs));
    expect(row?.readAt).toBeNull();
  });

  it('opens one of mine: marked read once, and says where it opens', async () => {
    const quote = await seed(USER_ID, { minutesAgo: 2 });
    const none = await seed(USER_ID, { minutesAgo: 1, link: null });
    const theirs = await seed(USER_2_ID);
    const open = (notificationId: string) =>
      me().POST('/v1/me/notifications/{notificationId}/open', {
        params: { path: { notificationId } },
      });

    const opened = await open(quote);
    expect(opened.response.status).toBe(200);
    expect(opened.data).toEqual({
      link: {
        app: 'web',
        path: '/account/projects/prj_1/quotes',
        url: `${DOMAINS.web}/account/projects/prj_1/quotes`,
      },
    });
    const firstRead = h.clock.now().toISOString();
    h.clock.advance(MINUTE);
    // Opened again: still read when it was first read.
    expect((await open(quote)).response.status).toBe(200);
    expect((await list()).find((i) => i.id === quote)?.readAt).toBe(firstRead);
    expect((await open(none)).data).toEqual({ link: null });

    // Another person's looks missing, and stays unread.
    expect((await open(theirs)).response.status).toBe(404);
    const [row] = await h.service.db
      .select()
      .from(notifications)
      .where(eq(notifications.id, theirs));
    expect(row?.readAt).toBeNull();
  });

  it('marks all of an app’s read, up to the time the page was shown', async () => {
    const shown = new Date(h.clock.now().getTime() - 2 * MINUTE).toISOString();
    await seed(USER_ID, { minutesAgo: 5 });
    await seed(USER_ID, { minutesAgo: 4, link: null });
    const pro = await seed(USER_ID, { minutesAgo: 3, link: `${DOMAINS.pro}/projects/prj_1` });
    const arrived = await seed(USER_ID, { minutesAgo: 1 });
    const theirs = await seed(USER_2_ID, { minutesAgo: 5 });

    const all = await me().POST('/v1/me/notifications/read-all', {
      body: { app: 'web', upTo: shown },
    });
    expect(all.data).toEqual({ marked: 2 });
    const unreadIds = (await h.service.db.select().from(notifications))
      .filter((row) => row.readAt === null)
      .map((row) => row.id)
      .sort();
    expect(unreadIds).toEqual([pro, arrived, theirs].sort());

    expect((await me().POST('/v1/me/notifications/read-all', { body: {} })).data).toEqual({
      marked: 2,
    });
    expect(await unread()).toBe(0);
    const theirCount = await h.client('user-2').GET('/v1/me/notifications/unread-count', {
      params: { query: {} },
    });
    expect(theirCount.data?.unread).toBe(1);
  });
});

describe('from an event', () => {
  it('keeps the app its link opens, so the right inbox lists it', async () => {
    const envelope = TemplateVersionPublishedV1.schema.parse({
      id: newId('evt'),
      type: 'templates.version.published.v1',
      occurredAt: h.clock.now().toISOString(),
      producer: 'core-api',
      data: {
        templateId: 'tpl_01M4T000000000000000000TPL',
        key: 'project.quote_received',
        type: 'message',
        version: 2,
        ownerKind: 'platform',
        ownerId: '',
        content: {
          category: 'transactional',
          channels: { email: { subject: 'A quote arrived', body: '<p>{{link}}</p>' } },
        },
        variablesSchema: {
          type: 'object',
          required: ['brand', 'link'],
          properties: { brand: { type: 'object' }, link: { type: 'string' } },
        },
      },
    });
    await consumeEvent(h.service.db, {
      consumer: 'comms.templates',
      raw: envelope,
      handle: (event, tx) => handleTemplateEvent(tx, event, h.clock),
    });
    h.people.set(USER_ID, [
      { ref: USER_ID, userId: USER_ID, email: 'usr@example.com', phone: null },
    ]);
    await consumeEvent(h.service.db, {
      consumer: 'comms',
      raw: {
        id: newId('evt'),
        type: 'projects.quote.sent.v1',
        occurredAt: h.clock.now().toISOString(),
        producer: 'core-api',
        data: {
          projectId: 'prj_01M4T00000000000000000PRJ1',
          quoteId: 'pqt_01M4T00000000000000000PQT1',
          customerId: USER_ID,
          vendorOrgId: 'org_01M4T0000000000000000VEND1',
          version: 1,
        },
      },
      prepare: (event) => h.notifier.recipientsOf(event),
      handle: (event, tx, recipients) =>
        h.notifier.handle(tx, event, recipients).then(() => undefined),
    });
    const [row] = await h.service.db.select().from(notifications);
    expect(row).toMatchObject({ app: 'web', recipientUserId: USER_ID });
    expect(await list({ app: 'web' })).toEqual([
      expect.objectContaining({
        title: 'A quote arrived',
        link: expect.objectContaining({
          app: 'web',
          path: expect.stringMatching(/^\/account\/projects\//),
        }),
      }),
    ]);
    expect(await list({ app: 'pro' })).toEqual([]);
  });
});
