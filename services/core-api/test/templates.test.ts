import { DEFAULT_EDITION, EDITION_PARTS, partOn } from '@platform/kernel';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { outboxEvents, templateVersions } from './schema';
import { SETTING_DEFINITIONS } from '../src/app';
import {
  BoqContent,
  createTemplateService,
  PLATFORM_MESSAGE_SEEDS,
  PLATFORM_SEEDS,
  platformSeeds,
  SEED_UPGRADES,
  seedPlatformTemplates,
  templateSettingKeys,
  upgradePlatformTemplates,
  withLiterals,
} from '../src/modules/templates';
import { MATERIALS, PROJECTS } from '../src/editions/load';
import { ORG_A, ORG_B, startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const OTP_SCHEMA = {
  type: 'object',
  required: ['code', 'brand'],
  properties: {
    code: { type: 'string', pattern: '^\\d{6}$' },
    brand: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } },
  },
};

const otpTemplate = {
  type: 'message' as const,
  key: 'otp.test',
  name: 'Test OTP',
  content: {
    category: 'security',
    channels: {
      sms: { body: 'Your {{brand.name}} code is {{code}}.' },
      email: {
        subject: '{{brand.name}} sign-in code',
        body: '<p>Your code is <b>{{code}}</b></p>',
      },
    },
  },
  variablesSchema: OTP_SCHEMA,
};

const vars = { code: '123456', brand: { name: 'Acme Homes' } };
const id = (templateId: string) => ({ params: { path: { templateId } } });

async function createPlatform(body = otpTemplate) {
  const res = await h.client('staff-admin').POST('/v1/platform/templates', { body });
  return res.data?.id as string;
}

describe('platform templates', () => {
  it('creates a draft, publishes it, emits the content and renders it per channel', async () => {
    const created = await h
      .client('staff-admin')
      .POST('/v1/platform/templates', { body: otpTemplate });
    expect(created.response.status).toBe(201);
    expect(created.data).toMatchObject({
      key: 'otp.test',
      latestVersion: 1,
      publishedVersion: null,
    });
    const templateId = created.data?.id as string;

    const published = await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/publish', id(templateId));
    expect(published.data).toMatchObject({ publishedVersion: 1 });

    const [event] = await h.service.db.select().from(outboxEvents);
    expect(event?.type).toBe('templates.version.published.v1');
    expect((event?.envelope as { data: { version: number; content: unknown } }).data).toMatchObject(
      {
        version: 1,
        content: otpTemplate.content,
      },
    );

    const rendered = await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/render', {
        ...id(templateId),
        body: { variables: vars },
      });
    expect(rendered.data).toEqual({
      version: 1,
      type: 'message',
      channels: {
        sms: { body: 'Your Acme Homes code is 123456.' },
        email: { subject: 'Acme Homes sign-in code', body: '<p>Your code is <b>123456</b></p>' },
      },
    });
  });

  it('keeps published versions immutable: editing makes a new draft and old versions still render', async () => {
    const templateId = await createPlatform();
    await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/publish', id(templateId));

    const edited = await h.client('staff-admin').PUT('/v1/platform/templates/{templateId}/draft', {
      ...id(templateId),
      body: {
        content: {
          ...otpTemplate.content,
          channels: { sms: { body: 'Code {{code}} for {{brand.name}}' } },
        },
        variablesSchema: OTP_SCHEMA,
      },
    });
    expect(edited.data).toMatchObject({ latestVersion: 2, publishedVersion: 1 });
    await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/publish', id(templateId));

    const v1 = await h.client('staff-admin').POST('/v1/platform/templates/{templateId}/render', {
      ...id(templateId),
      body: { version: 1, variables: vars },
    });
    expect(v1.data?.channels?.sms?.body).toBe('Your Acme Homes code is 123456.');
    const current = await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/render', {
        ...id(templateId),
        body: { variables: vars },
      });
    expect(current.data).toMatchObject({
      version: 2,
      channels: { sms: { body: 'Code 123456 for Acme Homes' } },
    });

    const versions = await h
      .client('staff-admin')
      .GET('/v1/platform/templates/{templateId}', id(templateId));
    expect(versions.data?.versions.map((v) => [v.version, v.status])).toEqual([
      [1, 'published'],
      [2, 'published'],
    ]);
  });

  it('validates templates and variable schemas when they are written', async () => {
    const badSyntax = await h.client('staff-admin').POST('/v1/platform/templates', {
      body: {
        ...otpTemplate,
        content: { ...otpTemplate.content, channels: { sms: { body: '{{#if}}' } } },
      },
    });
    expect(badSyntax.error?.error.code).toBe('TEMPLATE_INVALID');

    const badSchema = await h.client('staff-admin').POST('/v1/platform/templates', {
      body: { ...otpTemplate, variablesSchema: { type: 'nonsense' } },
    });
    expect(badSchema.error?.error.code).toBe('VARIABLES_SCHEMA_INVALID');

    const noChannels = await h.client('staff-admin').POST('/v1/platform/templates', {
      body: { ...otpTemplate, content: { category: 'security', channels: {} } },
    });
    expect(noChannels.error?.error.code).toBe('VALIDATION_FAILED');
  });

  it('rejects variables that do not match the schema', async () => {
    const templateId = await createPlatform();
    await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/publish', id(templateId));
    const res = await h.client('staff-admin').POST('/v1/platform/templates/{templateId}/render', {
      ...id(templateId),
      body: { variables: { code: 'abc' } },
    });
    expect(res.response.status).toBe(422);
    expect(res.error?.error.code).toBe('VARIABLES_INVALID');
  });

  it('refuses duplicate keys, empty publishes and rendering an unpublished template', async () => {
    const templateId = await createPlatform();
    const duplicate = await h
      .client('staff-admin')
      .POST('/v1/platform/templates', { body: otpTemplate });
    expect(duplicate.error?.error.code).toBe('TEMPLATE_KEY_EXISTS');

    const unpublishedRender = await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/render', {
        ...id(templateId),
        body: { variables: vars },
      });
    expect(unpublishedRender.error?.error.code).toBe('NOT_PUBLISHED');

    await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/publish', id(templateId));
    const again = await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/publish', id(templateId));
    expect(again.error?.error.code).toBe('NOTHING_TO_PUBLISH');

    const unpublished = await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/unpublish', id(templateId));
    expect(unpublished.data?.publishedVersion).toBeNull();
    const types = (await h.service.db.select().from(outboxEvents)).map((e) => e.type);
    expect(types).toContain('templates.template.unpublished.v1');
  });

  it('lets support read and render but not write, and keeps organisations out', async () => {
    const templateId = await createPlatform();
    await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/publish', id(templateId));
    expect(
      (await h.client('staff-support').GET('/v1/platform/templates')).data?.templates,
    ).toHaveLength(1);
    const write = await h.client('staff-support').POST('/v1/platform/templates', {
      body: { ...otpTemplate, key: 'other' },
    });
    expect(write.response.status).toBe(403);
    expect((await h.client('org-owner').GET('/v1/platform/templates')).response.status).toBe(403);
  });
});

describe('settings in templates (configuration.md §10 S3)', () => {
  const withSetting = (key: string) => ({
    ...otpTemplate,
    key: 'support.test',
    content: {
      category: 'transactional',
      channels: { sms: { body: `Write back within {{settings.${key}}} days, {{brand.name}}.` } },
    },
  });

  it('every platform seed of this tree’s edition names public settings only', () => {
    const publicKeys = new Set(SETTING_DEFINITIONS.filter((d) => d.public).map((d) => d.key));
    const named = platformSeeds(DEFAULT_EDITION).flatMap((seed) =>
      templateSettingKeys(seed.content),
    );
    if (partOn(DEFAULT_EDITION, 'projects')) {
      expect(named).toContain('projects.milestones.auto_release_days');
    }
    expect(named.filter((key) => !publicKeys.has(key))).toEqual([]);
  });

  it('gives a seed naming a product’s settings a part of that product', () => {
    // The settings each product's builder registers (none for a product this tree leaves out).
    const keysOf = (settings: Record<string, readonly { key: string }[]> | undefined) =>
      new Set(Object.values(settings ?? {}).flatMap((list) => list.map((d) => d.key)));
    const owned = {
      materials: keysOf(MATERIALS.builder?.registry.settings),
      projects: keysOf(PROJECTS.builder?.registry.settings),
    };
    for (const seed of PLATFORM_SEEDS) {
      const named = templateSettingKeys(seed.content);
      for (const product of ['materials', 'projects'] as const) {
        if (!named.some((key) => owned[product].has(key))) continue;
        expect(seed.part && EDITION_PARTS[seed.part], seed.key).toBe(product);
      }
    }
  });

  it('refuses a key that is not public or not a setting, and renders a public one', async () => {
    for (const key of ['support.tickets.auto_close_days', 'support.tickets.no_such_key']) {
      const refused = await h
        .client('staff-admin')
        .POST('/v1/platform/templates', { body: withSetting(key) });
      expect(refused.response.status, key).toBe(400);
      expect(JSON.stringify(refused.error)).toContain(
        `{{settings.${key}}} is not a public setting`,
      );
    }
    const created = await h
      .client('staff-admin')
      .POST('/v1/platform/templates', { body: withSetting('support.tickets.reopen_days') });
    const templateId = created.data?.id as string;
    await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/publish', id(templateId));
    const rendered = await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/render', {
        ...id(templateId),
        body: { variables: vars },
      });
    expect(rendered.data?.channels).toEqual({
      sms: { body: 'Write back within 7 days, Acme Homes.' },
    });
  });

  it('refuses naming settings without a key when saved, never later at a render', async () => {
    for (const body of ['{{#each settings}}{{this}}{{/each}}', 'All of them: {{settings}}']) {
      const refused = await h.client('staff-admin').POST('/v1/platform/templates', {
        body: {
          ...otpTemplate,
          key: 'support.test',
          content: { category: 'transactional', channels: { sms: { body } } },
        },
      });
      expect(refused.response.status, body).toBe(400);
      expect(refused.error?.error.code, body).toBe('TEMPLATE_INVALID');
    }
  });

  it('fails a render closed when a stored template names a key that is not public', async () => {
    const created = await h
      .client('staff-admin')
      .POST('/v1/platform/templates', { body: withSetting('support.tickets.reopen_days') });
    const templateId = created.data?.id as string;
    await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/publish', id(templateId));
    // As if saved before the key stopped being public.
    await h.service.db
      .update(templateVersions)
      .set({ content: withSetting('support.tickets.auto_close_days').content })
      .where(eq(templateVersions.templateId, templateId));
    const rendered = await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/render', {
        ...id(templateId),
        body: { variables: vars },
      });
    expect(rendered.response.status).toBe(422);
    expect(rendered.error?.error.code).toBe('TEMPLATE_SETTING_NOT_PUBLIC');
  });
});

describe('organisation templates', () => {
  // A bill of quantities (boq.md §2): stored and versioned, read as data, never rendered.
  const boq = {
    type: 'boq' as const,
    key: 'kitchen.mid',
    name: '2BHK kitchen, mid tier',
    content: {
      rooms: [{ room: 'Kitchen', rows: [{ item: 'Base cabinets', quantity: '12', unit: 'rft' }] }],
    },
    variablesSchema: { type: 'object' },
  };
  const org = (orgId: string) => ({ params: { path: { orgId } } });

  it('holds a BOQ to 200 rows across its rooms (boq.md B1)', () => {
    const room = (name: string, n: number) => ({
      room: name,
      rows: Array.from({ length: n }, () => ({ item: 'Tile', quantity: '1', unit: 'nos' })),
    });
    expect(BoqContent.safeParse({ rooms: [room('Hall', 100), room('Bath', 100)] }).success).toBe(
      true,
    );
    expect(BoqContent.safeParse({ rooms: [room('Hall', 150), room('Bath', 51)] }).success).toBe(
      false,
    );
  });

  it('lets the owner manage and members read, within their organisation only', async () => {
    const created = await h
      .client('org-owner')
      .POST('/v1/orgs/{orgId}/templates', { ...org(ORG_A), body: boq });
    expect(created.response.status).toBe(201);
    expect(created.data).toMatchObject({ ownerKind: 'org', type: 'boq' });

    const list = await h.client('org-member').GET('/v1/orgs/{orgId}/templates', org(ORG_A));
    expect(list.data?.templates.map((t) => t.key)).toEqual(['kitchen.mid']);
    const memberWrite = await h.client('org-member').POST('/v1/orgs/{orgId}/templates', {
      ...org(ORG_A),
      body: { ...boq, key: 'x' },
    });
    expect(memberWrite.response.status).toBe(403);
    expect(
      (await h.client('org-owner').GET('/v1/orgs/{orgId}/templates', org(ORG_B))).response.status,
    ).toBe(403);

    const otherOrgView = await h
      .client('org-owner')
      .GET('/v1/platform/templates/{templateId}', id(created.data?.id as string));
    expect(otherOrgView.response.status).toBe(403);
  });

  it('stores types without a renderer yet and says so when asked to render', async () => {
    const created = await h
      .client('org-owner')
      .POST('/v1/orgs/{orgId}/templates', { ...org(ORG_A), body: boq });
    const templateId = created.data?.id as string;
    await h.client('org-owner').POST('/v1/orgs/{orgId}/templates/{templateId}/publish', {
      params: { path: { orgId: ORG_A, templateId } },
    });
    const res = await h.client('org-owner').POST('/v1/orgs/{orgId}/templates/{templateId}/render', {
      params: { path: { orgId: ORG_A, templateId } },
      body: { variables: {} },
    });
    expect(res.error?.error.code).toBe('RENDERER_NOT_AVAILABLE');
  });

  const evil = { type: 'object', properties: { x: { type: 'string', pattern: '^(a|aa)+$' } } };

  it('refuses an organisation schema that runs its own regular expression; platform ones keep theirs (SVC-10)', async () => {
    const refused = await h.client('org-owner').POST('/v1/orgs/{orgId}/templates', {
      ...org(ORG_A),
      body: { ...boq, variablesSchema: evil },
    });
    expect(refused.response.status).toBe(400);
    expect(refused.error?.error.code).toBe('VARIABLES_SCHEMA_INVALID');
    expect(JSON.stringify(refused.error?.error.details)).toMatch(/pattern/);
    const shared = await h.client('org-owner').POST('/v1/orgs/{orgId}/templates', {
      ...org(ORG_A),
      body: { ...boq, variablesSchema: { $id: 'https://brand.example/s', type: 'object' } },
    });
    expect(shared.error?.error.code).toBe('VARIABLES_SCHEMA_INVALID');

    const platform = await h.client('staff-admin').POST('/v1/platform/templates', {
      body: {
        ...otpTemplate,
        key: 'otp.letters',
        variablesSchema: {
          ...OTP_SCHEMA,
          properties: { ...OTP_SCHEMA.properties, code: { type: 'string', pattern: '^[A-Z]{6}$' } },
        },
      },
    });
    expect(platform.response.status, JSON.stringify(platform.error)).toBe(201);
  });

  it('answers a stored unsafe schema with a typed error, not a blocked server (SVC-10)', async () => {
    const created = await h
      .client('org-owner')
      .POST('/v1/orgs/{orgId}/templates', { ...org(ORG_A), body: boq });
    const templateId = created.data?.id as string;
    const path = { params: { path: { orgId: ORG_A, templateId } } };
    await h.client('org-owner').POST('/v1/orgs/{orgId}/templates/{templateId}/publish', path);
    // As if saved before the checks existed.
    await h.service.db
      .update(templateVersions)
      .set({ variablesSchema: evil })
      .where(eq(templateVersions.templateId, templateId));
    const started = Date.now();
    const res = await h
      .client('org-member')
      .POST('/v1/orgs/{orgId}/templates/{templateId}/render', {
        ...path,
        body: { variables: { x: `${'a'.repeat(40)}!` } },
      });
    expect(res.response.status).toBe(422);
    expect(res.error?.error.code).toBe('VARIABLES_SCHEMA_INVALID');
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('cannot reach another organisation’s template through its own path', async () => {
    const created = await h
      .client('org-owner')
      .POST('/v1/orgs/{orgId}/templates', { ...org(ORG_A), body: boq });
    const platformAttempt = await h
      .client('staff-admin')
      .GET('/v1/platform/templates/{templateId}', id(created.data?.id as string));
    expect(platformAttempt.response.status).toBe(404);
  });
});

describe('seeds and the internal feed', () => {
  it('seeds every platform template once, and each renders with its example', async () => {
    const actor = { userId: 'system' };
    const seeds = platformSeeds(DEFAULT_EDITION);
    expect(await seedPlatformTemplates(h.service.db, h.clock, actor)).toBe(seeds.length);
    expect(await seedPlatformTemplates(h.service.db, h.clock, actor)).toBe(0);

    const feed = await h.client('svc-comms').GET('/internal/templates/published', {
      params: { query: { type: 'message' } },
    });
    // The Hindi and Kannada machine drafts stay unpublished until reviewed (i18n.md U15).
    expect(feed.data?.templates.map((t) => t.key).sort()).toEqual(
      PLATFORM_MESSAGE_SEEDS.filter((s) => !s.draft)
        .map((s) => s.key)
        .sort(),
    );
    expect(PLATFORM_MESSAGE_SEEDS.some((s) => s.draft)).toBe(true);

    const all = await h.client('staff-admin').GET('/v1/platform/templates', {
      params: { query: {} },
    });
    // BOQ templates are read as data by BOQ imports (boq.md §4), not rendered.
    for (const seed of seeds.filter((s) => s.type !== 'boq')) {
      const templateId = all.data?.templates.find((t) => t.key === seed.key)?.id as string;
      const res = await h.client('staff-admin').POST('/v1/platform/templates/{templateId}/render', {
        ...id(templateId),
        body: { variables: seed.example, ...(seed.draft ? { version: 1 } : {}) },
      });
      expect(res.response.status, `${seed.key}: ${JSON.stringify(res.error)}`).toBe(200);
      expect(res.data?.type).toBe(seed.type);
      expect(seed.type === 'message' ? res.data?.channels : res.data?.document).toBeDefined();
    }
  });

  it('leaves a project’s contract out of Materials, and seeds it in Projects and Combined', async () => {
    const actor = { userId: 'system' };
    const keys = (edition: 'combined' | 'materials' | 'projects') =>
      platformSeeds(edition).map((s) => s.key);
    expect(keys('combined')).toEqual(PLATFORM_SEEDS.map((s) => s.key));
    expect(keys('projects')).toContain('contract.service.standard');
    expect(keys('materials')).not.toContain('contract.service.standard');
    expect(keys('materials')).toContain('support.ticket.opened');

    expect(await seedPlatformTemplates(h.service.db, h.clock, actor, 'materials')).toBe(
      keys('materials').length,
    );
    const all = await h.client('staff-admin').GET('/v1/platform/templates', {
      params: { query: {} },
    });
    expect(all.data?.templates.map((t) => t.key)).not.toContain('contract.service.standard');
    // Combined later (the edition widened) adds what Materials left out, and nothing else.
    expect(await seedPlatformTemplates(h.service.db, h.clock, actor, 'combined')).toBe(
      PLATFORM_SEEDS.length - keys('materials').length,
    );
  });

  it('moves a template still as an older seed left it onto the new seed, never an edited one', async () => {
    const actor = { userId: 'system' };
    const owner = { kind: 'platform' as const, id: '' };
    const service = createTemplateService({ db: h.service.db, clock: h.clock });
    // As a database seeded before R2-74 holds them: the literal numbers.
    const old = (key: string, edit = (text: string) => text) => {
      const seed = PLATFORM_SEEDS.find((s) => s.key === key)!;
      const { literals } = SEED_UPGRADES.find((u) => u.key === key)!;
      const content = JSON.parse(edit(JSON.stringify(withLiterals(seed.content, literals))));
      return {
        type: seed.type,
        key,
        name: seed.name,
        content,
        variablesSchema: seed.variablesSchema,
      };
    };
    const ids = new Map<string, string>();
    for (const { key } of SEED_UPGRADES) {
      const row = await service.create(owner, old(key), actor);
      await service.publish(owner, row.id, actor);
      ids.set(key, row.id);
    }
    expect(JSON.stringify(old('org.invite').content)).toContain('expires in 7 days');
    // Ops reworded the resolved message, and have a draft of the invitation waiting.
    const reworded = old('support.ticket.resolved', (t) => t.replace('How did we do?', 'Rate us.'));
    await service.updateDraft(owner, ids.get('support.ticket.resolved')!, reworded, actor);
    await service.publish(owner, ids.get('support.ticket.resolved')!, actor);
    await service.updateDraft(owner, ids.get('org.invite')!, old('org.invite'), actor);

    expect(await upgradePlatformTemplates(h.service.db, h.clock, actor)).toBe(2);
    expect(await upgradePlatformTemplates(h.service.db, h.clock, actor)).toBe(0);
    const published = async (key: string) => {
      const { template, versions } = await service.get(owner, ids.get(key)!);
      return versions.find((v) => v.version === template.publishedVersion)!;
    };
    for (const key of ['contract.service.standard', 'support.ticket.opened']) {
      const now = await published(key);
      expect(now.version, key).toBe(2);
      expect(now.content).toEqual(PLATFORM_SEEDS.find((s) => s.key === key)!.content);
    }
    expect((await published('support.ticket.resolved')).content).toEqual(reworded.content);
    expect((await published('org.invite')).version).toBe(1);
    // Seeding afterwards adds the rest and leaves these as they are.
    expect(await seedPlatformTemplates(h.service.db, h.clock, actor)).toBe(
      platformSeeds(DEFAULT_EDITION).filter((s) => !SEED_UPGRADES.some((u) => u.key === s.key))
        .length,
    );
  });

  it('seeds the referral reward Comms sends for growth.referral.rewarded.v1 (R2-67)', () => {
    const seed = PLATFORM_MESSAGE_SEEDS.find((s) => s.key === 'growth.referral_rewarded');
    expect(seed?.content).toMatchObject({ category: 'lifecycle' });
    expect(Object.keys((seed?.content as { channels: object }).channels).sort()).toEqual([
      'email',
      'sms',
    ]);
    expect(seed?.variablesSchema).toMatchObject({
      required: ['brand', 'reward', 'link'],
      properties: { reward: { type: 'string' }, link: { type: 'string', format: 'uri' } },
    });
  });

  it('keeps the feed for services only', async () => {
    const res = await h.client('staff-admin').GET('/internal/templates/published', {
      params: { query: { type: 'message' } },
    });
    expect(res.response.status).toBe(403);
  });
});

describe('editing view and filters', () => {
  it('shows the latest draft for editing, renders a draft by version, and filters by type', async () => {
    const templateId = await createPlatform();
    await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/publish', id(templateId));
    await h.client('staff-admin').PUT('/v1/platform/templates/{templateId}/draft', {
      ...id(templateId),
      body: {
        name: 'Renamed OTP',
        description: 'Used for sign-in',
        content: {
          ...otpTemplate.content,
          channels: { sms: { body: 'New {{code}} {{brand.name}}' } },
        },
        variablesSchema: OTP_SCHEMA,
      },
    });
    // Saving again edits the same draft rather than creating version 3.
    const saved = await h.client('staff-admin').PUT('/v1/platform/templates/{templateId}/draft', {
      ...id(templateId),
      body: {
        content: {
          ...otpTemplate.content,
          channels: { sms: { body: 'Newer {{code}} {{brand.name}}' } },
        },
        variablesSchema: OTP_SCHEMA,
      },
    });
    expect(saved.data).toMatchObject({
      latestVersion: 2,
      name: 'Renamed OTP',
      description: 'Used for sign-in',
    });

    const view = await h
      .client('staff-admin')
      .GET('/v1/platform/templates/{templateId}', id(templateId));
    expect(view.data?.latest).toMatchObject({ version: 2, status: 'draft' });

    const preview = await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/render', {
        ...id(templateId),
        body: { version: 2, variables: vars },
      });
    expect(preview.data?.channels?.sms?.body).toBe('Newer 123456 Acme Homes');

    const missing = await h
      .client('staff-admin')
      .POST('/v1/platform/templates/{templateId}/render', {
        ...id(templateId),
        body: { version: 9, variables: vars },
      });
    expect(missing.response.status).toBe(404);

    const messages = await h.client('staff-admin').GET('/v1/platform/templates', {
      params: { query: { type: 'message' } },
    });
    const quotes = await h
      .client('staff-admin')
      .GET('/v1/platform/templates', { params: { query: { type: 'quote' } } });
    expect([messages.data?.templates.length, quotes.data?.templates.length]).toEqual([1, 0]);
  });
});
