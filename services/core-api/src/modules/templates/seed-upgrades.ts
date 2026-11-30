// Upgrades of platform seeds a database already holds (configuration.md §10 S3; R2-74 review).
// Seeding never overwrites a template (seeds.ts), so a database seeded before a seed's text named a
// setting keeps the literal number ("within 7 days") after the setting can change. A template still
// exactly as it was seeded, published with no draft waiting, gets the new seed as its next version;
// one Ops edited, or is editing, is left alone.
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, eq } from 'drizzle-orm';
import { templates, templateVersions } from './schema';
import { PLATFORM_SEEDS } from './seeds';
import { createTemplateService, type Actor } from './service';

export interface SeedUpgrade {
  key: string;
  /** Each `{{settings.<key>}}` the seed names now, and the literal the old seed had instead. */
  literals: Readonly<Record<string, string>>;
}

/** R2-74: the texts that stated a number a setting now holds. */
export const SEED_UPGRADES: readonly SeedUpgrade[] = [
  {
    key: 'contract.service.standard',
    literals: { '{{settings.projects.milestones.auto_release_days}}': '7' },
  },
  {
    key: 'support.ticket.opened',
    literals: { '{{settings.support.deadlines.grievance.resolve_days}}': '30' },
  },
  { key: 'support.ticket.resolved', literals: { '{{settings.support.tickets.reopen_days}}': '7' } },
  { key: 'org.invite', literals: { '{{settings.identity.invites.ttl_days}}': '7' } },
];

/** The content with each token put back as the literal it replaced. */
export function withLiterals(
  content: unknown,
  literals: Readonly<Record<string, string>>,
): unknown {
  if (typeof content === 'string') {
    return Object.entries(literals).reduce(
      (text, [token, literal]) => text.split(token).join(literal),
      content,
    );
  }
  if (Array.isArray(content)) return content.map((item) => withLiterals(item, literals));
  if (content !== null && typeof content === 'object') {
    return Object.fromEntries(
      Object.entries(content).map(([name, value]) => [name, withLiterals(value, literals)]),
    );
  }
  return content;
}

/** JSON with its keys sorted: jsonb keeps its own key order, so equal content compares equal. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_name, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );

/** Moves every platform template still exactly as an old seed left it; returns how many. */
export async function upgradePlatformTemplates(
  db: Db,
  clock: Clock,
  actor: Actor,
  upgrades: readonly SeedUpgrade[] = SEED_UPGRADES,
): Promise<number> {
  const service = createTemplateService({ db, clock });
  const owner = { kind: 'platform' as const, id: '' };
  let upgraded = 0;
  for (const upgrade of upgrades) {
    const seed = PLATFORM_SEEDS.find((s) => s.key === upgrade.key);
    if (!seed) continue;
    const [template] = await db
      .select()
      .from(templates)
      .where(
        and(
          eq(templates.ownerKind, 'platform'),
          eq(templates.ownerId, ''),
          eq(templates.key, upgrade.key),
        ),
      );
    // Missing (seeding creates it new), unpublished, or a draft waiting: not ours to move.
    if (!template?.publishedVersion || template.latestVersion !== template.publishedVersion) {
      continue;
    }
    const [current] = await db
      .select()
      .from(templateVersions)
      .where(
        and(
          eq(templateVersions.templateId, template.id),
          eq(templateVersions.version, template.publishedVersion),
        ),
      );
    const unedited =
      current !== undefined &&
      canonical(current.content) === canonical(withLiterals(seed.content, upgrade.literals)) &&
      canonical(current.variablesSchema) === canonical(seed.variablesSchema);
    if (!unedited) continue;
    await service.updateDraft(
      owner,
      template.id,
      { content: seed.content, variablesSchema: seed.variablesSchema },
      actor,
    );
    await service.publish(owner, template.id, actor);
    upgraded += 1;
  }
  return upgraded;
}
