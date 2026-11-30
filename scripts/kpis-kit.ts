// What `pnpm kpis:load`, `kpis:metabase` and `kpis:check` share (R1-46, docs/design/kpis.md): the
// local analytics sink as workers writes it, and the local Metabase's credentials.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AnalyticsEvent } from '../packages/analytics/src/index';
import { ROOT } from './local-env';

/** The database Metabase reads locally, and its read-only login. */
export const ANALYTICS_DB = 'analytics';
export const READER = 'metabase_ro';

/** Workers' JSONL sink (ADR-0016): `events/dt=<UTC day>/events.jsonl`. */
export function readSink(dir = process.env.ANALYTICS_DIR ?? '.local/analytics') {
  const root = join(ROOT, dir, 'events');
  const events: AnalyticsEvent[] = [];
  let rejected = 0;
  if (!existsSync(root)) return { events, rejected, root };
  for (const day of readdirSync(root).filter((name) => /^dt=\d{4}-\d{2}-\d{2}$/.test(name))) {
    const file = join(root, day, 'events.jsonl');
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let parsed: ReturnType<typeof AnalyticsEvent.safeParse>;
      try {
        parsed = AnalyticsEvent.safeParse(JSON.parse(line));
      } catch {
        rejected += 1;
        continue;
      }
      if (parsed.success) events.push(parsed.data);
      else rejected += 1;
    }
  }
  return { events, rejected, root };
}

export interface MetabaseSecrets {
  /** The `metabase_ro` role's password. */
  readerPassword: string;
  adminEmail: string;
  adminPassword: string;
}

/** Local only (.local is gitignored): made on first use, then reused. */
export function metabaseSecrets(): MetabaseSecrets {
  const file = join(ROOT, '.local/metabase.json');
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as MetabaseSecrets;
  const secrets: MetabaseSecrets = {
    readerPassword: randomBytes(18).toString('base64url'),
    adminEmail: 'kpis@brand.example',
    adminPassword: `${randomBytes(18).toString('base64url')}1a`,
  };
  mkdirSync(join(ROOT, '.local'), { recursive: true });
  writeFileSync(file, `${JSON.stringify(secrets, null, 2)}\n`);
  return secrets;
}
