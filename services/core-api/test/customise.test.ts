// The definition register (docs/design/adaptability.md §3, §14; R3-13): a two-person kind refused
// for its creator and activated by another; a one-person kind active at once; an active revision
// that cannot change, a new revision that supersedes it while documents keep theirs (A1, A3); a
// kind the release lacks disabling its items at boot with the reason (A5); caches reloading on the
// register's counter (C9); who may do what; and other services' read.
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { auditLog } from '@platform/db-kit';
import { AppError } from '@platform/kernel';
import { injectFetch } from '@platform/testing';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildApp, createCoreCustomise, ITEM_KINDS } from '../src/app';
import {
  configItems,
  defineItemKind,
  type Customise,
  type ItemKind,
} from '../src/modules/customise';
import { PRINCIPALS, startHarness, type Harness } from './harness';

/** An approval policy's stand-in: always two people (D-ADAPT-3). */
const POLICY = defineItemKind({
  kind: 'test_policy',
  label: 'Approval policy',
  help: 'Tests only.',
  schema: z.object({ approvers: z.array(z.string().min(1)).min(1).max(6) }),
  permission: 'approvals:policies:manage',
  twoPerson: () => true,
});
/**
 * A custom field's stand-in: one person unless it holds sensitive data or did (making a sensitive
 * field plain needs a second person too).
 */
const FIELD = defineItemKind({
  kind: 'test_field',
  label: 'Custom field',
  help: 'Tests only.',
  schema: z.object({ label: z.string().min(1).max(40), sensitive: z.boolean().default(false) }),
  permission: 'customise:manage',
  twoPerson: (body, previous) => body.sensitive || previous?.sensitive === true,
});
/** A webhook endpoint and an automation that calls one (dependsOn). */
const ENDPOINT = defineItemKind({
  kind: 'test_endpoint',
  label: 'Webhook endpoint',
  help: 'Tests only.',
  schema: z.object({ url: z.string().startsWith('https://') }),
  permission: 'webhooks:manage',
  twoPerson: () => true,
});
const RULE = defineItemKind({
  kind: 'test_rule',
  label: 'Automation',
  help: 'Tests only.',
  schema: z.object({ endpoint: z.string() }),
  permission: 'customise:manage',
  twoPerson: () => false,
  dependsOn: (body) => [{ kind: 'test_endpoint', key: body.endpoint }],
});
const KINDS = [POLICY, FIELD, ENDPOINT, RULE] as ItemKind[];
/** A translation pack's stand-in: bodies larger than the default, so only those in force are held. */
const BIG = defineItemKind({
  kind: 'test_big',
  label: 'Large item',
  help: 'Tests only.',
  schema: z.object({ text: z.string() }),
  permission: 'customise:manage',
  maxBodyBytes: 512 * 1024,
  twoPerson: () => false,
});
/**
 * A translation pack's size (R3-34: 2 MB as compact JSON) of many short messages, whose jsonb text
 * is larger still (a space after every `:` and `,`): what `config_items_ck` must take (0143).
 */
const PACK_SIZED = defineItemKind({
  kind: 'test_pack_sized',
  label: 'Pack-sized item',
  help: 'Tests only.',
  schema: z.object({ messages: z.record(z.string(), z.string()) }),
  permission: 'customise:manage',
  maxBodyBytes: 2 * 1024 * 1024,
  twoPerson: () => false,
});
/** A kind whose body keeps members it does not declare: a retire request's is not drafted. */
const LOOSE = defineItemKind({
  kind: 'test_loose',
  label: 'Loose item',
  help: 'Tests only.',
  schema: z.looseObject({ label: z.string() }),
  permission: 'customise:manage',
  twoPerson: () => false,
});

let h: Harness;
let customise: Customise;
let app: Awaited<ReturnType<typeof buildApp>>;
const others: Customise[] = [];

const register = (kinds: readonly ItemKind[] = KINDS) => {
  const made = createCoreCustomise({
    db: h.service.db,
    clock: h.clock,
    settings: h.deps.settings,
    kinds,
  });
  others.push(made);
  return made;
};
const client = (token: string) =>
  createCoreApiClient({
    baseUrl: 'http://core-api.test',
    fetch: injectFetch(app),
    getToken: () => token,
  });

beforeAll(async () => {
  h = await startHarness();
  customise = register();
  await customise.start();
  app = await buildApp({ ...h.deps, customise });
});
afterAll(async () => {
  for (const c of others) c.stop();
  await app?.close();
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await customise.reload();
});

const admin = () => client('staff-customise');
const second = () => client('staff-customise-second');
const userOf = (token: string) => (PRINCIPALS[token] as { userId: string }).userId;
const actorOf = (token: string) => ({
  id: userOf(token),
  permissions: PRINCIPALS[token]!.permissions as never,
});
const draft = (body: Record<string, unknown>, who = admin()) =>
  who.POST('/admin/customise/items', { body: body as never });
const step = (move: 'activate' | 'reject' | 'withdraw', id: string, who = second()) =>
  who.POST(`/admin/customise/items/{id}/${move}`, { params: { path: { id } } });
const events = async () =>
  (
    await h.service.db.execute<{ envelope: { data: Record<string, unknown> } }>(
      sql`select envelope from outbox_events where type = 'config.item.activated.v1' order by created_at`,
    )
  ).rows.map((r) => r.envelope.data);
const audits = async (id: string) =>
  (await h.service.db.select().from(auditLog).where(eq(auditLog.aggregateId, id)))
    .map((a) => a.action)
    .sort();
const codeOf = async (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => (error instanceof AppError ? error.code : String(error)),
  );
const policy = (approvers: string[]) => ({
  kind: 'test_policy',
  key: 'projects.quote.review',
  body: { approvers },
});

describe('a two-person kind (A2, C5)', () => {
  it('is refused for its creator and activated by another, audited and announced', async () => {
    const made = await draft({ ...policy(['projects:quotes:review']), note: 'Quote review' });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    expect(made.data).toMatchObject({
      kind: 'test_policy',
      key: 'projects.quote.review',
      revision: 1,
      baseRevision: null,
      status: 'draft',
      twoPerson: true,
      createdBy: userOf('staff-customise'),
      activatedBy: null,
    });
    expect(made.data!.bodySha256).toMatch(/^[0-9a-f]{64}$/);
    const id = made.data!.id;
    // Nothing in force while it waits: the shipped default applies.
    expect(customise.at(POLICY, 'projects.quote.review')).toBeNull();
    const queue = await client('staff-customise-reader').GET('/admin/customise/approvals');
    expect(queue.data?.drafts.map((d) => d.id)).toEqual([id]);

    const own = await step('activate', id, admin());
    expect(own.response.status).toBe(403);
    expect(own.error).toMatchObject({ error: { code: 'SECOND_PERSON_REQUIRED' } });
    // Reading the console is not enough to decide.
    expect((await step('activate', id, client('staff-customise-reader'))).response.status).toBe(
      403,
    );

    const activated = await step('activate', id);
    expect(activated.response.status, JSON.stringify(activated.error)).toBe(200);
    expect(activated.data).toMatchObject({
      status: 'active',
      activatedBy: userOf('staff-customise-second'),
      validFrom: h.clock.now().toISOString(),
    });
    // This instance reads it at once.
    expect(customise.at(POLICY, 'projects.quote.review')).toMatchObject({
      itemId: id,
      revision: 1,
      body: { approvers: ['projects:quotes:review'] },
    });
    expect(await audits(id)).toEqual(['customise.item.activated', 'customise.item.drafted']);
    expect(await events()).toEqual([
      {
        kind: 'test_policy',
        key: 'projects.quote.review',
        itemId: id,
        revision: 1,
        action: 'activated',
        validFrom: h.clock.now().toISOString(),
      },
    ]);
    // Decided once: neither activated again nor rejected.
    expect((await step('reject', id)).error).toMatchObject({
      error: { code: 'INVALID_TRANSITION' },
    });
  });

  it('needs the kind’s own permission to draft and to activate', async () => {
    const reader = await draft(policy(['a']), client('staff-customise-reader'));
    expect(reader.response.status).toBe(403);
    // Settings' admin has no customise:read: the route itself refuses.
    expect((await draft(policy(['a']), client('staff-settings'))).response.status).toBe(403);
    const endpoint = await draft(
      { kind: 'test_endpoint', key: 'crm', body: { url: 'https://crm.example' } },
      admin(),
    );
    expect(endpoint.data?.status).toBe('draft');
    // The second admin may activate settings but not webhook endpoints.
    expect((await step('activate', endpoint.data!.id)).error).toMatchObject({
      error: { code: 'FORBIDDEN' },
    });
  });

  it('is rejected by a second person or withdrawn by its author', async () => {
    const one = await draft(policy(['a']));
    const rejected = await step('reject', one.data!.id);
    expect(rejected.data).toMatchObject({
      status: 'rejected',
      closedBy: userOf('staff-customise-second'),
    });
    const two = await draft(policy(['b']));
    expect((await step('withdraw', two.data!.id)).response.status).toBe(403);
    expect((await step('withdraw', two.data!.id, admin())).data?.status).toBe('withdrawn');
    expect(await events()).toEqual([]);
  });
});

describe('a one-person kind', () => {
  it('is active at once; a sensitive body waits for a second person (D-ADAPT-3)', async () => {
    const plain = await draft({
      kind: 'test_field',
      key: 'leads.site_area',
      body: { label: 'Area' },
    });
    expect(plain.data).toMatchObject({
      status: 'active',
      twoPerson: false,
      body: { label: 'Area', sensitive: false },
      activatedBy: userOf('staff-customise'),
    });
    const sensitive = await draft({
      kind: 'test_field',
      key: 'leads.health',
      body: { label: 'Health', sensitive: true },
    });
    expect(sensitive.data).toMatchObject({ status: 'draft', twoPerson: true });
  });

  it('still needs a second person to make a sensitive field plain after retiring it', async () => {
    const sensitive = await draft({
      kind: 'test_field',
      key: 'leads.health',
      body: { label: 'Health', sensitive: true },
    });
    expect((await step('activate', sensitive.data!.id)).data?.status).toBe('active');
    h.clock.advance(1000);
    // Retiring a sensitive field takes two people too (ADAPT-1): asked, then confirmed.
    const asked = await step('withdraw', sensitive.data!.id, admin());
    expect(asked.data).toMatchObject({ status: 'draft', twoPerson: true, baseRevision: 1 });
    expect((await step('activate', asked.data!.id)).data?.status).toBe('withdrawn');
    expect((await customise.item(sensitive.data!.id)).status).toBe('withdrawn');
    // Nothing is in force now, but the redraft is compared with the body last activated.
    const plain = await draft({
      kind: 'test_field',
      key: 'leads.health',
      body: { label: 'Health' },
    });
    expect(plain.data).toMatchObject({ status: 'draft', twoPerson: true, baseRevision: null });
    const own = await step('activate', plain.data!.id, admin());
    expect(own.error).toMatchObject({ error: { code: 'SECOND_PERSON_REQUIRED' } });
    expect(customise.at(FIELD, 'leads.health')).toBeNull();
  });

  it('refuses a body or key that does not fit, and a kind the release lacks', async () => {
    const bad = await draft({ kind: 'test_field', key: 'leads.x', body: { label: '' } });
    expect(bad.response.status).toBe(422);
    expect(bad.error).toMatchObject({ error: { code: 'ITEM_INVALID' } });
    expect(
      (await draft({ kind: 'test_field', key: 'Leads', body: { label: 'a' } })).response.status,
    ).toBe(400);
    const unknown = await draft({ kind: 'test_gone', key: 'a.b', body: {} });
    expect(unknown.error).toMatchObject({ error: { code: 'ITEM_INVALID' } });
  });
});

describe('revisions (A1, A3)', () => {
  it('never change once active; a new revision supersedes, and a document keeps its own', async () => {
    const first = await draft(policy(['projects:quotes:review']));
    await step('activate', first.data!.id);
    const pinned = customise.ref(POLICY, 'projects.quote.review')!;
    expect(pinned).toEqual({
      kind: 'test_policy',
      key: 'projects.quote.review',
      itemId: first.data!.id,
      revision: 1,
    });

    // The database refuses an edit and a delete of the active revision: an edit in place is no
    // move of the ITEM machine (active → active), and one riding a legal close still changes
    // what the revision says.
    await expect(
      h.service.db.execute(
        sql`update config_items set body = '{"approvers":["x"]}' where id = ${first.data!.id}`,
      ),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringMatching(/not a transition/) }),
    });
    await expect(
      h.service.db.execute(
        sql`update config_items set body = '{"approvers":["x"]}', status = 'superseded',
          closed_by = 'usr_x', closed_at = now() where id = ${first.data!.id}`,
      ),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringMatching(/never edited/) }),
    });
    await expect(
      h.service.db.execute(
        sql`update config_items set status = 'draft' where id = ${first.data!.id}`,
      ),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringMatching(/not a transition/) }),
    });
    await expect(
      h.service.db.execute(sql`delete from config_items where id = ${first.data!.id}`),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringMatching(/never deleted/) }),
    });

    h.clock.advance(60_000);
    const next = await draft(policy(['projects:quotes:review', 'finance:approve']));
    expect(next.data).toMatchObject({ revision: 2, baseRevision: 1 });
    await step('activate', next.data!.id);
    const history = await client('staff-customise-reader').GET(
      '/admin/customise/history/{kind}/{key}',
      { params: { path: { kind: 'test_policy', key: 'projects.quote.review' } } },
    );
    expect(history.data?.items.map((i) => [i.revision, i.status])).toEqual([
      [2, 'active'],
      [1, 'superseded'],
    ]);
    expect(customise.at(POLICY, 'projects.quote.review')?.revision).toBe(2);
    // Before the second revision, the first was in force; a document made then keeps it.
    expect(
      customise.at(POLICY, 'projects.quote.review', new Date(h.clock.now().getTime() - 30_000))
        ?.revision,
    ).toBe(1);
    expect(customise.pinned(POLICY, pinned)?.body).toEqual({
      approvers: ['projects:quotes:review'],
    });
    expect(await audits(first.data!.id)).toContain('customise.item.superseded');
  });

  it('keeps its id, and who closed it only as it closes, in the database', async () => {
    const made = await draft(policy(['a']));
    const id = made.data!.id;
    const neverEdited = expect.objectContaining({
      cause: expect.objectContaining({ message: expect.stringMatching(/never edited/) }),
    });
    await expect(
      h.service.db.execute(
        sql`update config_items set status = 'rejected', closed_by = 'usr_x', closed_at = now(),
          id = 'cfi_renamed' where id = ${id}`,
      ),
    ).rejects.toMatchObject(neverEdited);
    await expect(
      h.service.db.execute(
        sql`update config_items set status = 'active', valid_from = now(), activated_by = 'usr_x',
          activated_at = now(), closed_by = 'usr_x', closed_at = now() where id = ${id}`,
      ),
    ).rejects.toMatchObject(neverEdited);
    expect((await customise.item(id)).status).toBe('draft');
  });

  it('activates a draft only over the revision it was drafted against', async () => {
    const a = await draft(policy(['a']));
    const b = await draft(policy(['b']), second());
    expect(a.data?.baseRevision).toBeNull();
    expect(b.data?.baseRevision).toBeNull();
    expect((await step('activate', a.data!.id)).data?.status).toBe('active');
    const stale = await step('activate', b.data!.id, admin());
    expect(stale.response.status).toBe(409);
    expect(stale.error).toMatchObject({ error: { code: 'ITEM_STALE' } });
  });

  it('is retired: nothing in force, announced, the shipped default applies', async () => {
    const field = await draft({
      kind: 'test_field',
      key: 'leads.site_area',
      body: { label: 'Area' },
    });
    h.clock.advance(1000);
    const retired = await step('withdraw', field.data!.id);
    expect(retired.data).toMatchObject({ status: 'withdrawn' });
    expect(customise.at(FIELD, 'leads.site_area')).toBeNull();
    expect((await events()).map((e) => e.action)).toEqual(['activated', 'retired']);
    expect(await audits(field.data!.id)).toContain('customise.item.retired');
  });
});

describe('retiring what took two people (R3-11 ADAPT-1)', () => {
  it('is asked for by one admin and confirmed by another, audited and announced', async () => {
    const made = await draft(policy(['projects:quotes:review']));
    await step('activate', made.data!.id);
    h.clock.advance(1000);
    const asked = await step('withdraw', made.data!.id, admin());
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(200);
    expect(asked.data).toMatchObject({
      kind: 'test_policy',
      key: 'projects.quote.review',
      revision: 2,
      baseRevision: 1,
      status: 'draft',
      twoPerson: true,
      body: { $retire: { revision: 1 } },
      createdBy: userOf('staff-customise'),
    });
    // In force while the request waits; asking again answers the same request.
    expect(customise.at(POLICY, 'projects.quote.review')?.revision).toBe(1);
    expect((await step('withdraw', made.data!.id, admin())).data?.id).toBe(asked.data!.id);
    const queue = await client('staff-customise-reader').GET('/admin/customise/approvals');
    expect(queue.data?.drafts.map((d) => d.id)).toEqual([asked.data!.id]);
    // Its author does not confirm it.
    const own = await step('activate', asked.data!.id, admin());
    expect(own.error).toMatchObject({ error: { code: 'SECOND_PERSON_REQUIRED' } });

    const confirmed = await step('activate', asked.data!.id);
    expect(confirmed.response.status, JSON.stringify(confirmed.error)).toBe(200);
    expect(confirmed.data).toMatchObject({
      status: 'withdrawn',
      closedBy: userOf('staff-customise-second'),
    });
    expect(customise.at(POLICY, 'projects.quote.review')).toBeNull();
    expect(await customise.item(made.data!.id)).toMatchObject({
      status: 'withdrawn',
      closedBy: userOf('staff-customise-second'),
    });
    expect((await events()).map((e) => e.action)).toEqual(['activated', 'retired']);
    expect(await audits(made.data!.id)).toContain('customise.item.retired');
    expect(await audits(asked.data!.id)).toEqual([
      'customise.item.retire_confirmed',
      'customise.item.retire_requested',
    ]);
  });

  it('is rejected, withdrawn by its author, or stale once another revision is in force', async () => {
    const made = await draft(policy(['a']));
    await step('activate', made.data!.id);
    h.clock.advance(1000);
    const asked = await step('withdraw', made.data!.id, admin());
    expect((await step('reject', asked.data!.id)).data?.status).toBe('rejected');
    expect(customise.at(POLICY, 'projects.quote.review')?.revision).toBe(1);
    const again = await step('withdraw', made.data!.id, admin());
    expect(again.data?.id).not.toBe(asked.data!.id);
    expect((await step('withdraw', again.data!.id, admin())).data?.status).toBe('withdrawn');
    // A new revision comes into force meanwhile: the request no longer says what it retires (A1).
    const third = await step('withdraw', made.data!.id, admin());
    const next = await draft(policy(['b']), second());
    expect((await step('activate', next.data!.id, admin())).data?.status).toBe('active');
    const stale = await step('activate', third.data!.id);
    expect(stale.error).toMatchObject({ error: { code: 'ITEM_STALE' } });
    expect(customise.at(POLICY, 'projects.quote.review')?.body).toEqual({ approvers: ['b'] });
    expect((await events()).filter((e) => e.action === 'retired')).toEqual([]);
  });

  it('is never drafted as a body', async () => {
    const loose = register([...KINDS, LOOSE]);
    await loose.start();
    await expect(
      loose.create(
        { kind: 'test_loose', key: 'leads.note', body: { label: 'a', $retire: { revision: 1 } } },
        actorOf('staff-customise'),
      ),
    ).rejects.toMatchObject({ code: 'ITEM_INVALID' });
    expect(
      await loose.create(
        { kind: 'test_loose', key: 'leads.note', body: { label: 'a' } },
        actorOf('staff-customise'),
      ),
    ).toMatchObject({ status: 'active' });
  });
});

describe('what the release no longer offers (A5)', () => {
  it('disables a kind the release lacks at boot, with the reason, and what names it', async () => {
    const endpoint = await draft({
      kind: 'test_endpoint',
      key: 'crm',
      body: { url: 'https://crm.example' },
    });
    // A third admin who may manage webhooks is the second person here.
    await customise.activate(endpoint.data!.id, {
      id: 'usr_third_admin',
      permissions: ['webhooks:manage', 'config:activate'],
    });
    const rule = await draft({ kind: 'test_rule', key: 'notify.crm', body: { endpoint: 'crm' } });
    expect(rule.data?.status).toBe('active');
    const pending = await draft({
      kind: 'test_endpoint',
      key: 'erp',
      body: { url: 'https://erp.example' },
    });
    expect(pending.data?.status).toBe('draft');
    // A rule naming an endpoint not in force is refused.
    const orphan = await draft({ kind: 'test_rule', key: 'notify.erp', body: { endpoint: 'erp' } });
    expect(orphan.error).toMatchObject({ error: { code: 'ITEM_DEPENDENCY_MISSING' } });

    // The next release drops the endpoint kind.
    const next = register([POLICY, FIELD, RULE] as ItemKind[]);
    const disabled = await next.start();
    expect(disabled.map((d) => d.id).sort()).toEqual(
      [endpoint.data!.id, pending.data!.id, rule.data!.id].sort(),
    );
    const rows = await h.service.db
      .select()
      .from(configItems)
      .where(eq(configItems.status, 'disabled'));
    const reasonOf = (id: string) => rows.find((r) => r.id === id)?.disabledReason;
    expect(reasonOf(endpoint.data!.id)).toBe('The kind "test_endpoint" is not in this release.');
    expect(reasonOf(pending.data!.id)).toBe('The kind "test_endpoint" is not in this release.');
    expect(reasonOf(rule.data!.id)).toBe('It names test_endpoint "crm", which is not in force.');
    expect(rows.every((r) => r.closedBy === 'system')).toBe(true);
    // Nothing refuses to start; the shipped default applies; the console and the event show it.
    expect(next.at(RULE, 'notify.crm')).toBeNull();
    expect((await events()).filter((e) => e.action === 'disabled')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ itemId: endpoint.data!.id, validFrom: null }),
        expect.objectContaining({ itemId: rule.data!.id }),
      ]),
    );
    // Only active items are announced: the draft never was in force.
    expect((await events()).some((e) => e.itemId === pending.data!.id)).toBe(false);
    const listed = await client('staff-customise-reader').GET('/admin/customise/items', {
      params: { query: { status: 'disabled' } },
    });
    expect(listed.data?.items).toHaveLength(3);
    expect(await audits(rule.data!.id)).toContain('customise.item.disabled');
    // A second boot finds nothing more to do.
    expect(await register([POLICY, FIELD, RULE] as ItemKind[]).start()).toEqual([]);
  });
});

describe('after a change (A5, a rolling deploy)', () => {
  it('re-checks only the items naming the changed one', async () => {
    const field = await draft({
      kind: 'test_field',
      key: 'leads.site_area',
      body: { label: 'Area' },
    });
    expect(field.data?.status).toBe('active');
    // An instance of another release, whose field takes shorter labels, not started (a boot
    // there would be its own full check).
    const OLD_FIELD = {
      ...FIELD,
      schema: z.object({ label: z.string().max(2), sensitive: z.boolean().default(false) }),
    } as unknown as ItemKind;
    const old = register([POLICY, OLD_FIELD, ENDPOINT, RULE] as ItemKind[]);
    const made = await old.create(policy(['a']), actorOf('staff-customise'));
    expect((await old.activate(made.id, actorOf('staff-customise-second'))).status).toBe('active');
    // The field names nothing that changed: it stays, though that instance cannot read it.
    const [row] = await h.service.db
      .select()
      .from(configItems)
      .where(eq(configItems.id, field.data!.id));
    expect(row?.status).toBe('active');
  });

  it('disables what names a retired item, with the reason', async () => {
    const endpoint = await draft({
      kind: 'test_endpoint',
      key: 'crm',
      body: { url: 'https://crm.example' },
    });
    await customise.activate(endpoint.data!.id, {
      id: 'usr_third_admin',
      permissions: ['webhooks:manage', 'config:activate'],
    });
    const rule = await draft({ kind: 'test_rule', key: 'notify.crm', body: { endpoint: 'crm' } });
    expect(rule.data?.status).toBe('active');
    h.clock.advance(1000);
    // An endpoint took two people, so retiring it does (ADAPT-1): the third admin confirms.
    const asked = await step('withdraw', endpoint.data!.id, admin());
    expect(asked.data?.status).toBe('draft');
    const confirmed = await customise.activate(asked.data!.id, {
      id: 'usr_third_admin',
      permissions: ['webhooks:manage', 'config:activate'],
    });
    expect(confirmed.status).toBe('withdrawn');
    expect((await customise.item(endpoint.data!.id)).status).toBe('withdrawn');
    const [row] = await h.service.db
      .select()
      .from(configItems)
      .where(eq(configItems.id, rule.data!.id));
    expect(row).toMatchObject({
      status: 'disabled',
      disabledReason: 'It names test_endpoint "crm", which is not in force.',
    });
  });
});

describe('caches (C9)', () => {
  it('reload on the register’s counter, which settings share', async () => {
    const elsewhere = register();
    await elsewhere.start();
    const before = await h.deps.settings.revisionIn(h.service.db);
    await draft({ kind: 'test_field', key: 'leads.site_area', body: { label: 'Area' } });
    expect(await h.deps.settings.revisionIn(h.service.db)).toBe(before + 1n);
    // Another instance still reads its copy until it sees the counter move.
    expect(elsewhere.at(FIELD, 'leads.site_area')).toBeNull();
    await elsewhere.refresh();
    expect(elsewhere.at(FIELD, 'leads.site_area')?.body).toEqual({
      label: 'Area',
      sensitive: false,
    });
  });

  it('hold a large kind’s bodies in force only, reading a superseded one on demand', async () => {
    const big = register([...KINDS, BIG]);
    await big.start();
    const actor = actorOf('staff-customise');
    await big.create({ kind: 'test_big', key: 'ta', body: { text: 'one' } }, actor);
    const pinned = big.ref(BIG, 'ta')!;
    const held = big.health().bodiesHeld;
    h.clock.advance(60_000);
    await big.create({ kind: 'test_big', key: 'ta', body: { text: 'two' } }, actor);
    // The new revision's body replaced the superseded one's: no more bodies are held.
    expect(big.at(BIG, 'ta')?.body).toEqual({ text: 'two' });
    expect(big.health().bodiesHeld).toBe(held);
    expect(() => big.pinned(BIG, pinned)).toThrow(/not held in memory/);
    // Other services asking for a past instant get the superseded body, read from the database.
    const past = new Date(h.clock.now().getTime() - 30_000);
    const answer = await big.forServices(['test_big'], past);
    expect(answer.items).toEqual([
      expect.objectContaining({ key: 'ta', revision: 1, body: { text: 'one' } }),
    ]);
    // A small kind keeps its history: its superseded body stays held.
    await big.create({ kind: 'test_field', key: 'leads.site_area', body: { label: 'A' } }, actor);
    const before = big.health().bodiesHeld;
    h.clock.advance(60_000);
    await big.create({ kind: 'test_field', key: 'leads.site_area', body: { label: 'B' } }, actor);
    expect(big.health().bodiesHeld).toBe(before + 1);
  });

  it('save a body as large as a translation pack, over the old 256 KB bound (0143)', async () => {
    const big = register([...KINDS, PACK_SIZED]);
    await big.start();
    // 140,000 messages of 14 bytes as compact JSON: just under 2 MB, about 2.3 MB as jsonb text.
    const messages = Object.fromEntries(
      Array.from({ length: 140_000 }, (_, i) => [`k${String(i).padStart(6, '0')}`, 'v']),
    );
    expect(Buffer.byteLength(JSON.stringify({ messages }), 'utf8')).toBeGreaterThan(256 * 1024);
    const saved = await big.create(
      { kind: 'test_pack_sized', key: 'ta', body: { messages } },
      actorOf('staff-customise'),
    );
    expect(saved.status).toBe('active');
    const sized = await h.service.db.execute<{ size: number }>(
      sql`select octet_length(body::text)::int as size from config_items where id = ${saved.id}`,
    );
    expect(sized.rows[0]!.size).toBeGreaterThan(2 * 1024 * 1024);
    expect(Object.keys(big.at(PACK_SIZED, 'ta')!.body.messages)).toHaveLength(140_000);
  });

  it('hand out frozen bodies', async () => {
    await draft({ kind: 'test_field', key: 'leads.site_area', body: { label: 'Area' } });
    const item = customise.at(FIELD, 'leads.site_area')!;
    expect(Object.isFrozen(item.body)).toBe(true);
  });
});

describe('other services’ read', () => {
  it('answers the items in force of the kinds asked, and names the kinds it lacks', async () => {
    await draft({ kind: 'test_field', key: 'leads.site_area', body: { label: 'Area' } });
    await draft({ kind: 'test_field', key: 'leads.health', body: { label: 'H', sensitive: true } });
    const read = await client('svc-payments').GET('/internal/customise/items', {
      params: { query: { kinds: 'test_field,test_gone' } },
    });
    expect(read.response.status, JSON.stringify(read.error)).toBe(200);
    expect(read.data).toEqual({
      items: [
        expect.objectContaining({
          kind: 'test_field',
          key: 'leads.site_area',
          revision: 1,
          body: { label: 'Area', sensitive: false },
        }),
      ],
      unknown: ['test_gone'],
    });
    // Staff do not read the internal route.
    expect(
      (
        await admin().GET('/internal/customise/items', {
          params: { query: { kinds: 'test_field' } },
        })
      ).response.status,
    ).toBe(403);
  });

  it('lists the kinds with their body schemas for the console', async () => {
    const kinds = await client('staff-customise-reader').GET('/admin/customise/kinds');
    expect(kinds.data?.kinds.map((k) => k.kind)).toEqual([
      'test_policy',
      'test_field',
      'test_endpoint',
      'test_rule',
    ]);
    expect(kinds.data?.kinds[1]).toMatchObject({
      permission: 'customise:manage',
      statutory: false,
      dated: false,
      schema: expect.objectContaining({ type: 'object' }),
    });
  });
});

describe('the release’s own register', () => {
  it('declares the release’s kinds (R3-20 onward) and refuses any other kind', async () => {
    expect(h.deps.customise.kinds().map((k) => k.kind)).toEqual(ITEM_KINDS.map((k) => k.kind));
    expect(
      await codeOf(
        h.deps.customise.create(
          { kind: 'test_field', key: 'leads.a', body: { label: 'a' } },
          actorOf('staff-customise'),
        ),
      ),
    ).toBe('ITEM_INVALID');
  });
});
