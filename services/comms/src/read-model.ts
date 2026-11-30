// Communications keeps its own copy of published platform message templates (design §3), fed by
// Templates events and bootstrapped from the internal feed.
import type { KnownEvent } from '@platform/contracts';
import {
  DEFAULT_LOCALE,
  localisedTemplateKey,
  parseLanguageCode,
  type LanguageCode,
} from '@platform/contracts/locales';
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq } from 'drizzle-orm';
import { templateVersions } from './db/schema';

export interface FeedTemplate {
  id: string;
  key: string;
  type: string;
  version: number;
  content: Record<string, unknown>;
  variablesSchema: Record<string, unknown>;
}

async function upsert(db: Db | Tx, template: FeedTemplate, at: Date) {
  await db
    .insert(templateVersions)
    .values({
      templateKey: template.key,
      version: template.version,
      templateId: template.id,
      content: template.content,
      variablesSchema: template.variablesSchema,
      status: 'published',
      publishedAt: at,
    })
    .onConflictDoNothing();
}

/** Applies a Templates event inside the consumer's transaction. */
export async function handleTemplateEvent(tx: Tx, event: KnownEvent, clock: Clock): Promise<void> {
  if (event.type === 'templates.version.published.v1') {
    const { data } = event;
    if (data.ownerKind !== 'platform' || data.type !== 'message') return;
    await upsert(
      tx,
      {
        id: data.templateId,
        key: data.key,
        type: data.type,
        version: data.version,
        content: data.content,
        variablesSchema: data.variablesSchema,
      },
      clock.now(),
    );
    return;
  }
  if (event.type === 'templates.template.unpublished.v1' && event.data.ownerKind === 'platform') {
    await tx
      .update(templateVersions)
      .set({ status: 'retired' })
      .where(eq(templateVersions.templateKey, event.data.key));
  }
}

/** Loads every published message template from the feed; returns how many were new. */
export async function syncTemplates(
  db: Db,
  clock: Clock,
  fetchPublished: () => Promise<FeedTemplate[]>,
): Promise<number> {
  let loaded = 0;
  for (const template of await fetchPublished()) {
    const [existing] = await db
      .select({ version: templateVersions.version })
      .from(templateVersions)
      .where(
        and(
          eq(templateVersions.templateKey, template.key),
          eq(templateVersions.version, template.version),
        ),
      );
    if (existing) continue;
    await upsert(db, template, clock.now());
    loaded += 1;
  }
  return loaded;
}

/**
 * The template in a person's language (R3-02, docs/design/i18n.md §5): `<key>.hi` or `<key>.kn`
 * when published, else the English `<key>`; since R3-34 any known language's (`<key>.ta`, made a
 * draft from a translation pack and published in Ops, adaptability.md §9). `locale` is a tag or
 * code from Identity; anything else is English.
 */
export async function templateIn(db: Db | Tx, key: string, locale: string | null | undefined) {
  const language: LanguageCode = parseLanguageCode(locale) ?? DEFAULT_LOCALE;
  if (language !== DEFAULT_LOCALE) {
    const localised = await currentTemplate(db, localisedTemplateKey(key, language));
    if (localised) return localised;
  }
  return currentTemplate(db, key);
}

/** The newest published version of a template, or undefined. */
export async function currentTemplate(db: Db | Tx, key: string) {
  const [row] = await db
    .select()
    .from(templateVersions)
    .where(and(eq(templateVersions.templateKey, key), eq(templateVersions.status, 'published')))
    .orderBy(desc(templateVersions.version))
    .limit(1);
  return row;
}
