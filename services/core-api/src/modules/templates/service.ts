// Templates (PRD §10, plan R0-08): versioned, owned by the platform, an organisation or a person.
// A version is editable while it is a draft and immutable once published; editing a published
// template starts a new draft. Old versions keep rendering.
import { TemplateUnpublishedV1, TemplateVersionPublishedV1 } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import {
  checkVariablesSchema,
  compileTemplate,
  settingKeysIn,
  settingsVariable,
  SETTINGS_VARIABLE,
  validateVariables,
  type SchemaTrust,
} from '@platform/templating';
import { and, asc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { templates, templateVersions } from './schema';
import {
  checkDocument,
  isDocumentType,
  PlanContent,
  renderDocument,
  renderPlan,
  type RenderContext,
  type TemplatePorts,
} from './documents';
import { ChecklistContent } from './documents/checklist';
import { CONTENT_SCHEMAS, MessageContent, type TemplateType } from './types';

export interface Owner {
  kind: 'platform' | 'org' | 'user';
  /** Empty for the platform. */
  id: string;
}

export interface Actor {
  userId: string;
  requestId?: string;
}

export interface TemplateInput {
  type: TemplateType;
  key: string;
  name: string;
  description?: string | undefined;
  content: Record<string, unknown>;
  variablesSchema: Record<string, unknown>;
}

export type RenderedChannels = {
  email?: { subject: string; body: string };
  sms?: { body: string };
  whatsapp?: { body: string };
  push?: { title: string; body: string };
};

const notFound = () => new AppError('NOT_FOUND', 404, 'Template not found.');
const planRequired = () =>
  new AppError('PLAN_REQUIRED', 403, 'This template is on the Pro plan; start Pro to use it.');

/** Network's plans (pro-subscription.md §6): whether a business may use advanced templates. */
export interface TemplateEntitlements {
  advancedTemplates(orgId: string): Promise<boolean>;
}

interface RenderInput {
  version?: number | undefined;
  variables: Record<string, unknown>;
  /** Setting values the document keeps (C3), printed instead of the register's at its date. */
  settings?: Readonly<Record<string, unknown>> | undefined;
}

/**
 * The settings a template may name as `{{settings.<key>}}` (configuration.md §10 S3): public keys
 * only, so a template never prints a value staff keep to themselves; read at the render's date.
 */
export interface TemplateSettings {
  isPublic(key: string): boolean;
  values(keys: readonly string[], at: Date): Record<string, unknown>;
}

/** Every text in a template's content, wherever its type keeps it. */
function textsOf(content: unknown): string[] {
  if (typeof content === 'string') return [content];
  if (Array.isArray(content)) return content.flatMap(textsOf);
  if (content !== null && typeof content === 'object')
    return Object.values(content).flatMap(textsOf);
  return [];
}

/**
 * The settings a template's content names, each once. A text that does not parse, or names
 * `settings` without a key (`{{settings}}`, `{{#each settings}}`), is refused here (400
 * `TEMPLATE_INVALID`), so it is caught when the template is saved, never when a contract is
 * accepted.
 */
export function templateSettingKeys(content: unknown): string[] {
  return [
    ...new Set(
      // Texts that are not templates (codes, units) cannot name a setting.
      textsOf(content).flatMap((text) => (text.includes('{{') ? settingKeysIn(text) : [])),
    ),
  ];
}

const notPublic = (keys: readonly string[], status: number) =>
  new AppError(
    status === 400 ? 'VALIDATION_FAILED' : 'TEMPLATE_SETTING_NOT_PUBLIC',
    status,
    'A template may name public settings only.',
    {
      issues: keys.map((key) => ({
        path: SETTINGS_VARIABLE,
        message: `{{settings.${key}}} is not a public setting`,
      })),
    },
  );

/**
 * A named setting must be a public key. Without the register (the seeding script), the platform's
 * own seeds are trusted: a test checks every seed against the registry.
 */
function checkSettingKeys(content: unknown, settings: TemplateSettings | undefined): void {
  const keys = templateSettingKeys(content);
  if (!settings) return;
  const unknown = keys.filter((key) => !settings.isPublic(key));
  if (unknown.length > 0) throw notPublic(unknown, 400);
}

/**
 * The variables with the named settings' values: those the document keeps (`pinned`, such as a
 * contract's release window, C3), else the register's at `at`. A key that is not public (any
 * more) fails the render: a template never prints a value staff keep to themselves.
 */
function withSettings(
  content: unknown,
  variables: Record<string, unknown>,
  at: Date,
  settings: TemplateSettings | undefined,
  pinned: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  const keys = templateSettingKeys(content);
  if (keys.length === 0) return variables;
  const hidden = settings ? keys.filter((key) => !settings.isPublic(key)) : [];
  if (hidden.length > 0) throw notPublic(hidden, 422);
  const kept = keys.filter((key) => Object.hasOwn(pinned, key));
  const read = keys.filter((key) => !Object.hasOwn(pinned, key));
  if (read.length > 0 && !settings) {
    throw new AppError('SETTINGS_UNAVAILABLE', 503, 'This template needs settings to render.');
  }
  const values = {
    ...(read.length > 0 ? settings!.values(read, at) : {}),
    ...Object.fromEntries(kept.map((key) => [key, pinned[key]])),
  };
  return { ...variables, [SETTINGS_VARIABLE]: settingsVariable(values) };
}

/** Only the platform's own variables schemas are trusted; an organisation's or person's are not. */
const trustOf = (ownerKind: string): SchemaTrust =>
  ownerKind === 'platform' ? 'trusted' : 'untrusted';

const isUniqueViolation = (error: unknown): boolean =>
  (error as { cause?: { code?: string } }).cause?.code === '23505' ||
  (error as { code?: string }).code === '23505';

/**
 * Validates content for its type, the variables schema (held to the untrusted subset unless the
 * platform wrote it), that every message body compiles, and what document types check against
 * other modules (quote work items, upload categories).
 */
export async function validateTemplate(
  type: TemplateType,
  content: unknown,
  variablesSchema: unknown,
  ports?: TemplatePorts,
  trust: SchemaTrust = 'untrusted',
  settings?: TemplateSettings,
): Promise<void> {
  const parsed = CONTENT_SCHEMAS[type].safeParse(content);
  if (!parsed.success) {
    throw new AppError('VALIDATION_FAILED', 400, 'The template content is not valid.', {
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }
  const schemaCheck = checkVariablesSchema(variablesSchema, { trust });
  if (!schemaCheck.ok) {
    throw new AppError(
      'VARIABLES_SCHEMA_INVALID',
      400,
      'The variables schema is not valid JSON Schema.',
      {
        errors: schemaCheck.errors,
      },
    );
  }
  if (type === 'message') renderMessage(MessageContent.parse(content), null);
  if (isDocumentType(type)) await checkDocument(type, content, ports);
  checkSettingKeys(content, settings);
}

/** Compiles every channel; renders them when variables are given. */
function renderMessage(
  content: z.infer<typeof MessageContent>,
  variables: Record<string, unknown> | null,
) {
  const out: RenderedChannels = {};
  const run = (source: string, escape: 'html' | 'none') => {
    const render = compileTemplate(source, { escape });
    return variables ? render(variables) : '';
  };
  const { email, sms, whatsapp, push } = content.channels;
  if (email) out.email = { subject: run(email.subject, 'none'), body: run(email.body, 'html') };
  if (sms) out.sms = { body: run(sms.body, 'none') };
  if (whatsapp) out.whatsapp = { body: run(whatsapp.body, 'none') };
  if (push) out.push = { title: run(push.title, 'none'), body: run(push.body, 'none') };
  return out;
}

/**
 * Whether a published platform template of this type and key exists: what `renderPlatform` finds
 * (a stage template's inspection checklist, adaptability.md §5.1).
 */
export async function platformTemplatePublished(
  db: Db,
  type: TemplateType,
  key: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: templates.id })
    .from(templates)
    .where(
      and(
        eq(templates.ownerKind, 'platform'),
        eq(templates.ownerId, ''),
        eq(templates.type, type),
        eq(templates.key, key),
        isNotNull(templates.publishedVersion),
      ),
    );
  return row !== undefined;
}

export function createTemplateService({
  db,
  clock,
  ports,
  settings,
  entitlements,
}: {
  db: Db;
  clock: Clock;
  /** Catalogue and Pricing, for quote and upload templates (templates.md §6). */
  ports?: TemplatePorts | undefined;
  /** The register, for `{{settings.<key>}}` (configuration.md §10 S3). */
  settings?: TemplateSettings | undefined;
  /** Who may use advanced platform templates; none without it (P6). */
  entitlements?: TemplateEntitlements | undefined;
}) {
  /** P6: whether a business may use advanced platform templates now. */
  const mayUseAdvanced = (orgId: string) =>
    entitlements?.advancedTemplates(orgId) ?? Promise.resolve(false);
  /** P6: an advanced platform template, for a business not on Pro now. */
  const lockedFor = async (template: typeof templates.$inferSelect, orgId: string) =>
    template.ownerKind === 'platform' && template.advanced && !(await mayUseAdvanced(orgId));
  /** Whose rate cards a render uses: the person's, the organisation's, then the platform's (§4). */
  const contextFor = (owner: Owner, renderer: string | undefined): RenderContext => {
    const platform = { kind: 'platform' as const, id: '' };
    // A member's own cards apply within their organisation only (§4).
    const member = renderer ? [{ kind: 'member' as const, id: `${owner.id}:${renderer}` }] : [];
    const owners =
      owner.kind === 'org'
        ? [...member, { kind: 'org' as const, id: owner.id }, platform]
        : [platform];
    return { owners, at: clock.now() };
  };

  async function owned(tx: Tx | Db, owner: Owner, templateId: string, lock = false) {
    const query = tx.select().from(templates).where(eq(templates.id, templateId));
    const [row] = lock ? await query.for('update') : await query;
    if (!row || row.ownerKind !== owner.kind || row.ownerId !== owner.id) throw notFound();
    return row;
  }

  async function version(tx: Tx | Db, templateId: string, number: number) {
    const [row] = await tx
      .select()
      .from(templateVersions)
      .where(
        and(eq(templateVersions.templateId, templateId), eq(templateVersions.version, number)),
      );
    if (!row) throw new AppError('NOT_FOUND', 404, `Version ${number} not found.`);
    return row;
  }

  async function audit(tx: Tx, actor: Actor, action: string, templateId: string, after?: unknown) {
    await writeAudit(
      tx,
      {
        actor: { type: 'user', id: actor.userId },
        action,
        aggregate: { type: 'template', id: templateId },
        ...(after === undefined ? {} : { after }),
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );
  }

  const ownerData = (row: typeof templates.$inferSelect) => ({
    ownerKind: row.ownerKind,
    ownerId: row.ownerId,
  });

  /** A version of `template` rendered: message channels, or a document (T2). */
  async function renderTemplate(
    template: typeof templates.$inferSelect,
    input: RenderInput,
    context: RenderContext,
  ) {
    const number = input.version ?? template.publishedVersion;
    if (number === null)
      throw new AppError('NOT_PUBLISHED', 409, 'This template has no published version.');
    const row = await version(db, template.id, number);
    const check = validateVariables(row.variablesSchema, input.variables, {
      trust: trustOf(template.ownerKind),
    });
    if (!check.ok) {
      throw new AppError('VARIABLES_INVALID', 422, 'The variables do not match the template.', {
        errors: check.errors,
      });
    }
    // Added after the check: a template's own schema never has to declare the settings.
    const variables = withSettings(
      row.content,
      input.variables,
      context.at,
      settings,
      input.settings,
    );
    if (template.type === 'message') {
      return {
        version: number,
        type: template.type,
        channels: renderMessage(MessageContent.parse(row.content), variables),
      };
    }
    if (isDocumentType(template.type)) {
      return {
        version: number,
        type: template.type,
        document: await renderDocument(template.type, row.content, variables, {
          ports,
          context,
        }),
      };
    }
    throw new AppError(
      'RENDERER_NOT_AVAILABLE',
      422,
      `Rendering ${template.type} templates is not available yet.`,
    );
  }

  const api = {
    async create(owner: Owner, input: TemplateInput, actor: Actor) {
      if (owner.kind === 'org' && input.type === 'plan') {
        // The platform sets the payment plans between customer and vendor (milestone-plans.md L2).
        throw new AppError('PLAN_TEMPLATES_PLATFORM_ONLY', 422, 'Payment plans are set by us.');
      }
      await validateTemplate(
        input.type,
        input.content,
        input.variablesSchema,
        ports,
        trustOf(owner.kind),
        settings,
      );
      const now = clock.now();
      const templateId = newId('tpl');
      try {
        return await db.transaction(async (tx) => {
          const [row] = await tx
            .insert(templates)
            .values({
              id: templateId,
              type: input.type,
              key: input.key,
              name: input.name,
              description: input.description ?? null,
              ownerKind: owner.kind,
              ownerId: owner.id,
              latestVersion: 1,
              createdBy: actor.userId,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await tx.insert(templateVersions).values({
            id: newId('tpv'),
            templateId,
            version: 1,
            content: input.content,
            variablesSchema: input.variablesSchema,
            status: 'draft',
            createdBy: actor.userId,
            createdAt: now,
          });
          await audit(tx, actor, 'template.created', templateId, {
            key: input.key,
            type: input.type,
          });
          return row as typeof templates.$inferSelect;
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError(
            'TEMPLATE_KEY_EXISTS',
            409,
            `A template with key "${input.key}" already exists.`,
          );
        }
        throw error;
      }
    },

    async updateDraft(
      owner: Owner,
      templateId: string,
      input: Pick<TemplateInput, 'content' | 'variablesSchema'> & {
        name?: string;
        description?: string;
      },
      actor: Actor,
    ) {
      return db.transaction(async (tx) => {
        const template = await owned(tx, owner, templateId, true);
        await validateTemplate(
          template.type,
          input.content,
          input.variablesSchema,
          ports,
          trustOf(template.ownerKind),
          settings,
        );
        const latest = await version(tx, templateId, template.latestVersion);
        const now = clock.now();
        let latestVersion = template.latestVersion;
        if (latest.status === 'draft') {
          await tx
            .update(templateVersions)
            .set({ content: input.content, variablesSchema: input.variablesSchema })
            .where(eq(templateVersions.id, latest.id));
        } else {
          latestVersion += 1;
          await tx.insert(templateVersions).values({
            id: newId('tpv'),
            templateId,
            version: latestVersion,
            content: input.content,
            variablesSchema: input.variablesSchema,
            status: 'draft',
            createdBy: actor.userId,
            createdAt: now,
          });
        }
        const [row] = await tx
          .update(templates)
          .set({
            latestVersion,
            updatedAt: now,
            ...(input.name ? { name: input.name } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
          })
          .where(eq(templates.id, templateId))
          .returning();
        await audit(tx, actor, 'template.draft.saved', templateId, { version: latestVersion });
        return row as typeof templates.$inferSelect;
      });
    },

    async publish(owner: Owner, templateId: string, actor: Actor) {
      return db.transaction(async (tx) => {
        const template = await owned(tx, owner, templateId, true);
        const latest = await version(tx, templateId, template.latestVersion);
        if (latest.status !== 'draft') {
          throw new AppError('NOTHING_TO_PUBLISH', 409, 'The latest version is already published.');
        }
        const now = clock.now();
        await tx
          .update(templateVersions)
          .set({ status: 'published', publishedAt: now })
          .where(eq(templateVersions.id, latest.id));
        const [row] = await tx
          .update(templates)
          .set({ publishedVersion: latest.version, updatedAt: now })
          .where(eq(templates.id, templateId))
          .returning();
        await enqueueEvent(
          tx,
          TemplateVersionPublishedV1,
          {
            data: {
              templateId,
              key: template.key,
              type: template.type,
              version: latest.version,
              ...ownerData(template),
              content: latest.content,
              variablesSchema: latest.variablesSchema,
            },
            producer: 'core-api',
            ...(actor.requestId ? { requestId: actor.requestId } : {}),
          },
          clock,
        );
        await audit(tx, actor, 'template.published', templateId, { version: latest.version });
        return row as typeof templates.$inferSelect;
      });
    },

    async unpublish(owner: Owner, templateId: string, actor: Actor) {
      return db.transaction(async (tx) => {
        const template = await owned(tx, owner, templateId, true);
        const [row] = await tx
          .update(templates)
          .set({ publishedVersion: null, updatedAt: clock.now() })
          .where(eq(templates.id, templateId))
          .returning();
        await enqueueEvent(
          tx,
          TemplateUnpublishedV1,
          {
            data: { templateId, key: template.key, ...ownerData(template) },
            producer: 'core-api',
            ...(actor.requestId ? { requestId: actor.requestId } : {}),
          },
          clock,
        );
        await audit(tx, actor, 'template.unpublished', templateId);
        return row as typeof templates.$inferSelect;
      });
    },

    async get(owner: Owner, templateId: string) {
      const template = await owned(db, owner, templateId);
      const versions = await db
        .select()
        .from(templateVersions)
        .where(eq(templateVersions.templateId, templateId))
        .orderBy(asc(templateVersions.version));
      return { template, versions };
    },

    list(owner: Owner, filter: { type?: TemplateType | undefined }) {
      return db
        .select()
        .from(templates)
        .where(
          and(
            eq(templates.ownerKind, owner.kind),
            eq(templates.ownerId, owner.id),
            filter.type ? eq(templates.type, filter.type) : undefined,
          ),
        )
        .orderBy(asc(templates.key));
    },

    async render(
      owner: Owner,
      templateId: string,
      input: RenderInput,
      /** The person rendering, whose personal rate cards apply. */
      renderer?: string,
    ) {
      const template = await owned(db, owner, templateId);
      return renderTemplate(template, input, contextFor(owner, renderer));
    },

    /**
     * An organisation's own template or a platform one, rendered for the organisation: its
     * members' and its own rate cards apply before the platform's (projects.md P3).
     */
    async renderForOrg(
      orgId: string,
      templateId: string,
      input: { version?: number | undefined; variables: Record<string, unknown> },
      renderer: string,
    ) {
      const [template] = await db.select().from(templates).where(eq(templates.id, templateId));
      const usable =
        template &&
        (template.ownerKind === 'platform' ||
          (template.ownerKind === 'org' && template.ownerId === orgId));
      if (!usable) throw notFound();
      if (await lockedFor(template, orgId)) throw planRequired();
      return renderTemplate(template, input, contextFor({ kind: 'org', id: orgId }, renderer));
    },

    /**
     * Quote content that is no template (an AI quote draft, ai-quote-drafts.md §6): checked as a
     * template's save checks it (active work items of its service), then rendered for the
     * organisation with the rate owners `renderForOrg` uses (§4, T3, T5).
     */
    async renderQuoteContentForOrg(
      orgId: string,
      content: Record<string, unknown>,
      variables: Record<string, unknown>,
      renderer: string,
    ) {
      await checkDocument('quote', content, ports);
      return renderDocument('quote', content, variables, {
        ports,
        context: contextFor({ kind: 'org', id: orgId }, renderer),
      });
    },

    /** The rate each work item would get now in a quote the organisation's member renders (§4). */
    async ratesForOrg(
      orgId: string,
      renderer: string,
      workItemIds: readonly string[],
      city: string,
    ) {
      if (!ports) {
        throw new AppError('RENDERER_NOT_AVAILABLE', 422, 'Quotes need the catalogue and pricing.');
      }
      const context = contextFor({ kind: 'org', id: orgId }, renderer);
      return ports.resolveRates(context.owners, workItemIds, city, context.at);
    },

    /**
     * A published `tasks` checklist the business may use, its own or the platform's, as the tasks
     * in order (crew-attendance.md C6).
     */
    async taskList(orgId: string, templateId: string) {
      const [template] = await db.select().from(templates).where(eq(templates.id, templateId));
      const usable =
        template?.type === 'checklist' &&
        template.publishedVersion !== null &&
        (template.ownerKind === 'platform' ||
          (template.ownerKind === 'org' && template.ownerId === orgId));
      const parsed = usable
        ? ChecklistContent.safeParse(
            (await version(db, template.id, template.publishedVersion!)).content,
          )
        : undefined;
      if (!usable || !parsed?.success || parsed.data.purpose !== 'tasks') {
        throw new AppError('TASK_LIST_NOT_FOUND', 404, 'No such published task list.');
      }
      // P6: an advanced platform list starts a milestone's tasks on Pro only; lists started stay.
      if (await lockedFor(template, orgId)) throw planRequired();
      return {
        id: template.id,
        name: template.name,
        version: template.publishedVersion!,
        tasks: parsed.data.sections.flatMap((s) =>
          s.items.map((i) => ({ label: i.label, required: i.required })),
        ),
      };
    },

    /** The business's and the platform's published `tasks` checklists, by name. */
    async taskLists(orgId: string) {
      const rows = await db
        .select({
          id: templates.id,
          name: templates.name,
          ownerKind: templates.ownerKind,
          advanced: templates.advanced,
          version: templateVersions.version,
          content: templateVersions.content,
        })
        .from(templates)
        .innerJoin(
          templateVersions,
          and(
            eq(templateVersions.templateId, templates.id),
            eq(templateVersions.version, templates.publishedVersion),
          ),
        )
        .where(
          and(
            eq(templates.type, 'checklist'),
            or(
              eq(templates.ownerKind, 'platform'),
              and(eq(templates.ownerKind, 'org'), eq(templates.ownerId, orgId)),
            ),
          ),
        )
        .orderBy(asc(templates.name));
      // P6: advanced platform lists are offered on Pro only.
      const pro = await mayUseAdvanced(orgId);
      return rows.flatMap((row) => {
        if (row.ownerKind === 'platform' && row.advanced && !pro) return [];
        const parsed = ChecklistContent.safeParse(row.content);
        if (!parsed.success || parsed.data.purpose !== 'tasks') return [];
        const tasks = parsed.data.sections.reduce((n, s) => n + s.items.length, 0);
        return [{ id: row.id, name: row.name, version: row.version, tasks }];
      });
    },

    /**
     * A published `safety` checklist the business may use, its own or the platform's, with its
     * items in order (site-safety.md S8, FG-25); 404 `TEMPLATE_NOT_FOUND` for anything else.
     */
    async safetyChecklist(orgId: string, templateId: string) {
      const [template] = await db.select().from(templates).where(eq(templates.id, templateId));
      const usable =
        template?.type === 'checklist' &&
        template.publishedVersion !== null &&
        (template.ownerKind === 'platform' ||
          (template.ownerKind === 'org' && template.ownerId === orgId));
      const parsed = usable
        ? ChecklistContent.safeParse(
            (await version(db, template.id, template.publishedVersion!)).content,
          )
        : undefined;
      if (!usable || !parsed?.success || parsed.data.purpose !== 'safety') {
        throw new AppError('TEMPLATE_NOT_FOUND', 404, 'No such published safety checklist.');
      }
      return {
        id: template.id,
        name: template.name,
        version: template.publishedVersion!,
        items: parsed.data.sections.flatMap((s) =>
          s.items.map((i) => ({ key: i.key, label: i.label })),
        ),
      };
    },

    /** The business's and the platform's published `safety` checklists, by name (FG-25). */
    async safetyChecklists(orgId: string) {
      const rows = await db
        .select({
          id: templates.id,
          name: templates.name,
          version: templateVersions.version,
          content: templateVersions.content,
        })
        .from(templates)
        .innerJoin(
          templateVersions,
          and(
            eq(templateVersions.templateId, templates.id),
            eq(templateVersions.version, templates.publishedVersion),
          ),
        )
        .where(
          and(
            eq(templates.type, 'checklist'),
            or(
              eq(templates.ownerKind, 'platform'),
              and(eq(templates.ownerKind, 'org'), eq(templates.ownerId, orgId)),
            ),
          ),
        )
        .orderBy(asc(templates.name));
      return rows.flatMap((row) => {
        const parsed = ChecklistContent.safeParse(row.content);
        if (!parsed.success || parsed.data.purpose !== 'safety') return [];
        const items = parsed.data.sections.flatMap((s) =>
          s.items.map((i) => ({ key: i.key, label: i.label })),
        );
        return [{ id: row.id, name: row.name, version: row.version, items }];
      });
    },

    /**
     * A published platform quality checklist by key, its points in order: a `qc` or `handover`
     * list for a contract's Exhibit A, a `snag` list for the customer's form
     * (qc-snags-handover.md Q1, §3). Undefined when there is none, or it is for something else.
     */
    async qualityChecklist(key: string) {
      const [template] = await db
        .select()
        .from(templates)
        .where(
          and(
            eq(templates.ownerKind, 'platform'),
            eq(templates.type, 'checklist'),
            eq(templates.key, key),
            isNotNull(templates.publishedVersion),
          ),
        );
      if (!template) return undefined;
      const parsed = ChecklistContent.safeParse(
        (await version(db, template.id, template.publishedVersion!)).content,
      );
      if (!parsed.success || !['qc', 'handover', 'snag'].includes(parsed.data.purpose)) {
        return undefined;
      }
      return {
        key,
        name: template.name,
        version: template.publishedVersion!,
        purpose: parsed.data.purpose as 'qc' | 'handover' | 'snag',
        items: parsed.data.sections.flatMap((s) =>
          s.items.map((i) => ({ key: i.key, label: i.label, required: i.required })),
        ),
      };
    },

    /** A published platform plan template, by id or key, as a project's plan starts from it. */
    async plan(by: { id: string } | { key: string }) {
      const [template] = await db
        .select()
        .from(templates)
        .where(
          and(
            eq(templates.ownerKind, 'platform'),
            'id' in by ? eq(templates.id, by.id) : eq(templates.key, by.key),
          ),
        );
      // Plans are the platform's alone (milestone-plans.md L2), published.
      const usable = template?.type === 'plan' && template.publishedVersion !== null;
      if (!usable) {
        throw new AppError('PLAN_TEMPLATE_NOT_FOUND', 404, 'No such published plan template.');
      }
      const row = await version(db, template.id, template.publishedVersion!);
      const parsed = PlanContent.safeParse(row.content);
      if (!parsed.success) {
        throw new AppError('TEMPLATE_OUTDATED', 422, 'This plan template needs updating.');
      }
      // L4: a milestone's checklist is a published platform checklist, whoever wrote the plan.
      const keys = parsed.data.milestones.flatMap((m) => (m.checklistKey ? [m.checklistKey] : []));
      const published = new Set(
        keys.length === 0
          ? []
          : (
              await db
                .select({ key: templates.key })
                .from(templates)
                .where(
                  and(
                    eq(templates.type, 'checklist'),
                    eq(templates.ownerKind, 'platform'),
                    isNotNull(templates.publishedVersion),
                    inArray(templates.key, keys),
                  ),
                )
            ).map((t) => t.key),
      );
      return {
        templateId: template.id,
        version: row.version,
        content: {
          ...parsed.data,
          milestones: parsed.data.milestones.map(({ checklistKey, ...m }) =>
            checklistKey && published.has(checklistKey) ? { ...m, checklistKey } : m,
          ),
        },
      };
    },

    /**
     * A plan from given content (the project's plan in force, milestone-plans.md L3) into amounts
     * and dates.
     */
    renderPlan(content: unknown, variables: { contractValuePaise: string; startDate: string }) {
      const parsed = PlanContent.safeParse(content);
      if (!parsed.success) {
        throw new AppError('CONTRACT_PLAN_INVALID', 422, 'This payment plan cannot be drawn up.');
      }
      return renderPlan(parsed.data, variables);
    },

    /**
     * A published platform template by key, rendered (Projects' checklists, plans, contracts).
     * `settings` are values the document keeps, printed instead of the register's (C3).
     */
    async renderPlatform(
      key: string,
      variables: Record<string, unknown>,
      options: { renderer?: string; settings?: Readonly<Record<string, unknown>> } = {},
    ) {
      const owner = { kind: 'platform' as const, id: '' };
      const [row] = await db
        .select({ id: templates.id })
        .from(templates)
        .where(
          and(
            eq(templates.ownerKind, 'platform'),
            eq(templates.ownerId, ''),
            eq(templates.key, key),
          ),
        );
      if (!row) throw new AppError('TEMPLATE_NOT_FOUND', 422, `No platform template ${key}.`);
      return api.render(
        owner,
        row.id,
        { variables, ...(options.settings ? { settings: options.settings } : {}) },
        options.renderer,
      );
    },

    /**
     * Pro's template library (pro-app.md §4): the organisation's own templates with the version a
     * render would use (published, else the latest draft) and the platform's published ones. A
     * locked template comes without its content (NET-2): what Pro adds is shown, never handed over.
     */
    async library(orgId: string, type: TemplateType) {
      const usable = sql<number>`case when ${templates.ownerKind} = 'platform' then ${templates.publishedVersion} else coalesce(${templates.publishedVersion}, ${templates.latestVersion}) end`;
      const rows = await db
        .select({ template: templates, version: templateVersions })
        .from(templates)
        .innerJoin(
          templateVersions,
          and(eq(templateVersions.templateId, templates.id), eq(templateVersions.version, usable)),
        )
        .where(
          and(
            eq(templates.type, type),
            or(
              and(eq(templates.ownerKind, 'org'), eq(templates.ownerId, orgId)),
              and(eq(templates.ownerKind, 'platform'), isNotNull(templates.publishedVersion)),
            ),
          ),
        )
        .orderBy(asc(templates.ownerKind), asc(templates.name));
      // P6: advanced ones stay listed, locked, so a business sees what Pro adds.
      const pro = await mayUseAdvanced(orgId);
      return rows.map(({ template, version }) => {
        const locked = template.ownerKind === 'platform' && template.advanced && !pro;
        return {
          template,
          version: version.version,
          content: locked ? null : version.content,
          locked,
        };
      });
    },

    /** Ops mark a platform template advanced: on the Pro plan only (pro-subscription.md §4). */
    async setAdvanced(templateId: string, advanced: boolean, actor: Actor) {
      return db.transaction(async (tx) => {
        await owned(tx, { kind: 'platform', id: '' }, templateId, true);
        const [row] = await tx
          .update(templates)
          .set({ advanced, updatedAt: clock.now() })
          .where(eq(templates.id, templateId))
          .returning();
        await audit(tx, actor, 'template.advanced', templateId, { advanced });
        return row as typeof templates.$inferSelect;
      });
    },

    /**
     * Duplicate-and-edit (pro-app.md §4): an own template (its latest version) or a published
     * platform one, copied into a new draft of the organisation.
     */
    async duplicate(
      orgId: string,
      templateId: string,
      input: { key: string; name: string },
      actor: Actor,
    ) {
      const [source] = await db.select().from(templates).where(eq(templates.id, templateId));
      const own = source?.ownerKind === 'org' && source.ownerId === orgId;
      const platform = source?.ownerKind === 'platform' && source.publishedVersion !== null;
      if (!source || (!own && !platform)) throw notFound();
      if (await lockedFor(source, orgId)) throw planRequired();
      const from = await version(
        db,
        source.id,
        own ? source.latestVersion : source.publishedVersion!,
      );
      return api.create(
        { kind: 'org', id: orgId },
        {
          type: source.type as TemplateType,
          key: input.key,
          name: input.name,
          description: source.description ?? undefined,
          content: from.content,
          variablesSchema: from.variablesSchema,
        } as TemplateInput,
        actor,
      );
    },

    /** Published platform templates with their content, for Communications to bootstrap from. */
    async listPublished(type: TemplateType) {
      return db
        .select({
          id: templates.id,
          key: templates.key,
          name: templates.name,
          type: templates.type,
          version: templateVersions.version,
          content: templateVersions.content,
          variablesSchema: templateVersions.variablesSchema,
        })
        .from(templates)
        .innerJoin(
          templateVersions,
          and(
            eq(templateVersions.templateId, templates.id),
            eq(templateVersions.version, templates.publishedVersion),
          ),
        )
        .where(
          and(
            eq(templates.ownerKind, 'platform'),
            eq(templates.type, type),
            isNotNull(templates.publishedVersion),
          ),
        )
        .orderBy(asc(templates.key));
    },
  };
  return api;
}

export type TemplateService = ReturnType<typeof createTemplateService>;
