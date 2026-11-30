// The pack a page hands its client components (R3-34, docs/design/adaptability.md §9): only the
// namespaces client components read, the list kept equal to the catalogues of the message files
// the browser's bundle brings in, so server rendering keeps the whole pack and the page's payload
// carries no more of it than the browser translates.
import { readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_EDITION } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { CLIENT_NAMESPACES, clientPack } from '../src/i18n/client-pack';
import { clientGraph } from './i18n-scan';

const SRC = join(__dirname, '..', 'src');
const MESSAGES = join(SRC, 'i18n', 'messages');

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
const sourceFiles = walk(SRC).filter((path) => /\.tsx?$/.test(path) && !path.endsWith('.d.ts'));

describe('the pack client components get (R3-34)', () => {
  it('holds only the namespaces client components read', () => {
    const first = CLIENT_NAMESPACES[0]!;
    const pack: Record<string, Record<string, string>> = {
      [first]: { a: 'அ' },
      notAClientNamespace: { b: 'ஆ' },
    };
    expect(clientPack(pack)).toEqual({ [first]: { a: 'அ' } });
    expect(clientPack({})).toEqual({});
    expect(clientPack(null)).toBeNull();
    // Inherited names are not namespaces a pack has.
    expect(clientPack(Object.create({ [first]: { a: 'அ' } }) as never)).toEqual({});
  });

  // It imports every message file the browser's bundle reaches: past vitest's 5 s default on a
  // shared gate VM (TF-01 baseline, 2026-10-29).
  it('lists exactly the catalogues of the message files the browser’s bundle brings in', async () => {
    const files = [...clientGraph(sourceFiles)].filter((path) => dirname(path) === MESSAGES);
    const read = new Set<string>();
    for (const file of files) {
      const module = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
      for (const [name, value] of Object.entries(module)) {
        const namespace = (value as { namespace?: unknown } | null)?.namespace;
        if (typeof namespace === 'string') read.add(name);
      }
    }
    expect(read.size).toBeGreaterThan(0);
    // A product's tree keeps the whole list: the other product's client components are gone, so a
    // few namespaces are listed that nothing in it reads (a few bytes more), never one missing.
    if (DEFAULT_EDITION === 'combined') expect([...CLIENT_NAMESPACES]).toEqual([...read].sort());
    else expect([...read].filter((name) => !CLIENT_NAMESPACES.includes(name))).toEqual([]);
  }, 30_000);
});
