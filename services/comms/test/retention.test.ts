// Inbox retention (src/retention.ts; messaging.md Q3, operations-gaps.md O4): messages go a year
// after they were written, their conversations stay as they were, and the purge is batched,
// repeatable and observable.
import { newId } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { asc, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app';
import { conversationMessages, conversations } from '../src/db/schema';
import { createRetention, RETENTION_DAYS, type RetentionDeps } from '../src/retention';
import { createSealer } from '../src/seal';
import { startHarness, type Harness } from './harness';

const DAY = 24 * 60 * 60_000;
const DATA_KEY = Buffer.alloc(32, 7).toString('base64');

let h: Harness;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeAll(async () => {
  h = await startHarness();
  // The inbox routes need the data key that seals phone numbers.
  app = await buildApp({ ...h.deps, dataKey: DATA_KEY });
});
afterAll(async () => {
  await app?.close();
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const ago = (days: number) => new Date(h.clock.now().getTime() - days * DAY);
const retention = (options: Partial<RetentionDeps> = {}) =>
  createRetention({ db: h.service.db, clock: h.clock, ...options });

/** A WhatsApp thread whose last message was `days` ago. */
async function conversation(days: number) {
  const id = newId('cnv');
  const at = ago(days);
  await h.service.db.insert(conversations).values({
    id,
    channel: 'whatsapp',
    phoneHash: `hash-${id}`,
    phoneEnc: createSealer(DATA_KEY).seal('+919900000001'),
    status: 'open',
    lastInboundAt: at,
    lastMessageAt: at,
    createdAt: ago(800),
    updatedAt: at,
  });
  return id;
}

async function message(conversationId: string, days: number) {
  const id = newId('cmg');
  await h.service.db.insert(conversationMessages).values({
    id,
    conversationId,
    direction: 'in',
    body: `written ${days} days ago`,
    provider: 'mock',
    providerMessageId: id,
    status: 'received',
    authorKind: 'contact',
    createdAt: ago(days),
  });
  return id;
}

/** Message ids left, sorted. */
async function remaining() {
  const rows = await h.service.db
    .select({ id: conversationMessages.id })
    .from(conversationMessages)
    .orderBy(asc(conversationMessages.id));
  return rows.map((row) => row.id);
}

const allConversations = () =>
  h.service.db.select().from(conversations).orderBy(asc(conversations.id));

/** Records how many rows each DELETE statement takes from the messages. */
async function recordDeletes() {
  const { db } = h.service;
  await db.execute(sql`create table delete_statements (seq serial, n int)`);
  await db.execute(sql`create function record_delete() returns trigger language plpgsql as $$
    begin
      insert into delete_statements (n) select count(*) from gone;
      return null;
    end $$`);
  await db.execute(sql`create trigger record_delete after delete on conversation_messages
    referencing old table as gone for each statement execute function record_delete()`);
  return {
    async statements() {
      const { rows } = await db.execute<{ n: number }>(
        sql`select n from delete_statements order by seq`,
      );
      return rows.map((row) => row.n);
    },
    async stop() {
      await db.execute(sql`drop function record_delete cascade`);
      await db.execute(sql`drop table delete_statements`);
    },
  };
}

describe('inbox retention purge', () => {
  it('erases messages 366 days old, keeps those of 365 and 364 days and every conversation', async () => {
    const thread = await conversation(1);
    const quiet = await conversation(400);
    await message(thread, 400);
    await message(thread, 366);
    // 365 days falls short of a year that has a leap day in it.
    const kept = [await message(thread, 365), await message(thread, 364), await message(thread, 1)];
    await message(quiet, 400);
    const before = await allConversations();

    expect(await retention().purgeMessages()).toBe(3);
    expect(await remaining()).toEqual(kept.sort());
    // Conversations are untouched, their last_*_at included.
    expect(await allConversations()).toEqual(before);
    expect(before.map((row) => row.id)).toEqual([thread, quiet].sort());
  });

  it('changes nothing when run again', async () => {
    const thread = await conversation(1);
    await message(thread, 400);
    const kept = [await message(thread, 10)];
    const job = retention();

    expect(await job.purgeMessages()).toBe(1);
    expect(await job.purgeMessages()).toBe(0);
    expect(await remaining()).toEqual(kept);
  });

  it('works through a backlog in batches', async () => {
    const thread = await conversation(1);
    // Five old ones: two full batches of two, then a short one.
    for (let i = 0; i < 5; i += 1) await message(thread, 400);
    const kept = [await message(thread, 10)];
    const deletes = await recordDeletes();

    try {
      expect(await retention({ batchSize: 2 }).purgeMessages()).toBe(5);
      expect(await deletes.statements()).toEqual([2, 2, 1]);
    } finally {
      await deletes.stop();
    }
    expect(await remaining()).toEqual(kept);
  });

  it('runs a full default batch, then stops at the short one', async () => {
    const thread = await conversation(1);
    await h.service.db.execute(sql`
      insert into conversation_messages
        (id, conversation_id, direction, body, provider, status, author_kind, created_at)
      select 'cmg_old_' || n, ${thread}, 'in', 'old', 'mock', 'received', 'contact',
             ${ago(400).toISOString()}::timestamptz
      from generate_series(1, 1001) as n`);
    const kept = [await message(thread, 10)];
    const deletes = await recordDeletes();

    try {
      expect(await retention().purgeMessages()).toBe(1_001);
      expect(await deletes.statements()).toEqual([1_000, 1]);
    } finally {
      await deletes.stop();
    }
    expect(await remaining()).toEqual(kept);
  });

  it('leaves messages another instance has locked to that instance', async () => {
    const thread = await conversation(1);
    const held = await message(thread, 400);
    await message(thread, 400);
    const other = await h.service.pool.connect();

    try {
      await other.query('begin');
      await other.query('select 1 from conversation_messages where id = $1 for update', [held]);
      expect(await retention().purgeMessages()).toBe(1);
      expect(await remaining()).toEqual([held]);
    } finally {
      await other.query('rollback');
      other.release();
    }
  });

  it('stops before the next batch once shutdown aborts it', async () => {
    const thread = await conversation(1);
    for (let i = 0; i < 3; i += 1) await message(thread, 400);
    const shutdown = new AbortController();
    shutdown.abort();

    expect(await retention({ batchSize: 2 }).purgeMessages(shutdown.signal)).toBe(0);
    expect(await remaining()).toHaveLength(3);
  });

  it('logs what it erased and emits the count as a metric', async () => {
    const thread = await conversation(1);
    await message(thread, 400);
    await message(thread, 400);
    const info = vi.fn();

    await retention({ logger: { info } as unknown as Logger }).purgeMessages();
    expect(info).toHaveBeenCalledWith(
      { purged: 2, cutoff: ago(RETENTION_DAYS).toISOString() },
      'inbox retention purge done',
    );
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({
        MessagesPurged: 2,
        _aws: expect.objectContaining({
          CloudWatchMetrics: [expect.objectContaining({ Namespace: 'platform/comms' })],
        }),
      }),
      'metric MessagesPurged',
    );
  });

  it('leaves a conversation with only old messages in the inbox, with an empty history', async () => {
    const quiet = await conversation(400);
    await message(quiet, 400);
    await message(quiet, 380);
    expect(await retention().purgeMessages()).toBe(2);

    const inbox = (path: string) =>
      app.inject({ method: 'GET', url: path, headers: { authorization: 'Bearer staff-support' } });
    const list = await inbox('/admin/conversations');
    expect(list.statusCode).toBe(200);
    expect(list.json().conversations).toEqual([
      expect.objectContaining({ id: quiet, lastMessageAt: ago(400).toISOString() }),
    ]);
    const detail = await inbox(`/admin/conversations/${quiet}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({
      conversation: { id: quiet, lastInboundAt: ago(400).toISOString() },
      phone: '+91 ••••• •0001',
      replyOpen: false,
      messages: [],
    });
  });
});
