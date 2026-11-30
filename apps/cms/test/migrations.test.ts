// The S3 storage plugin's columns on media (20261016_174045_media_prefix). The plugin is only in
// the config when MEDIA_BUCKET is set, so a migration generated without it sees the columns as
// gone and drops them; every upload then fails on the missing `prefix` (batch 25a's gate).
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = new URL('../src/migrations/', import.meta.url);
const files = readdirSync(dir)
  .filter((file) => /^\d{8}_\d{6}_\w+\.ts$/.test(file))
  .sort();
const STORAGE_COLUMNS = ['prefix', '_objectkey'];

describe('the migrations keep the storage plugin’s columns on media', () => {
  it.each(files)('%s does not drop them on the way up', (file) => {
    const source = readFileSync(new URL(file, dir), 'utf8');
    const up = source.split('export async function down')[0] ?? '';
    for (const column of STORAGE_COLUMNS) {
      expect(up).not.toContain(`ALTER TABLE "cms"."media" DROP COLUMN "${column}"`);
    }
  });

  it('the latest snapshot has them, so the next generated migration does not drop them', () => {
    const latest = files.at(-1)?.replace(/\.ts$/, '.json');
    expect(latest).toBeDefined();
    const snapshot = JSON.parse(readFileSync(new URL(latest ?? '', dir), 'utf8')) as {
      tables: Record<string, { columns: Record<string, unknown> } | undefined>;
    };
    expect(Object.keys(snapshot.tables['cms.media']?.columns ?? {})).toEqual(
      expect.arrayContaining(STORAGE_COLUMNS),
    );
  });
});
