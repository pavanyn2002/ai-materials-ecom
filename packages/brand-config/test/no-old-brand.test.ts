// TB-01's guard: no file in the repository names the old brand, or describes the product as a
// copy of, or a comparison with, another one. The test walks the tree from the root (build output,
// dependencies and local state skipped) and lists every file and line that does. The patterns are
// assembled at run time, so this file never matches them.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** The old brand's letters, joined only here, matched in any case. */
const OLD_BRAND = new RegExp(
  [['t', 'a', 't', 'v', 'a'].join(''), ['pavan', 'yn2002'].join('')].join('|'),
  'i',
);
// The second: the owner's account on the code host, which a sold copy does not carry (TB-03).

/** Words that frame the product against another codebase rather than on its own terms. */
const COMPARISON = new RegExp(
  [
    ['ero', 'ei'].join(''),
    ['\\bpar', 'ity\\b'].join(''),
    ['\\bpm[- _]?plat', 'form'].join(''),
    ['\\bPM ad', 'min\\b'].join(''),
    ['design/refer', 'ence'].join(''),
    ['direct-par', 'ity'].join(''),
    ['\\bfo', 'rk(s|ed|-only)?\\b'].join(''),
  ].join('|'),
  'i',
);

/** Folders never searched: dependencies, build and test output, gate logs and local state. */
const SKIPPED_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  'dist',
  'build',
  'coverage',
  '.turbo',
  'test-results',
  'playwright-report',
  'gate-logs',
  'storybook-static',
  '.local',
  // The working copy's own agent configuration (hooks with the owner's local paths); the exported
  // repository leaves it out (TB-03).
  '.claude',
]);

/** Files whose bytes are not text. */
const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.pdf',
  '.zip',
  '.gz',
  '.tgz',
  '.br',
  '.mp4',
  '.webm',
  '.mp3',
  '.wasm',
  '.jar',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
]);

/** Text files hold no NUL byte in their first 8 KiB; binary ones nearly always do. */
function isBinary(bytes: Buffer): boolean {
  return bytes.subarray(0, 8192).includes(0);
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

/** Every regular text file under `dir`, skipped folders, links and binaries left out. */
function textFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    // A worktree's `.git` is a file naming the main checkout's folder: skipped like the folder.
    if (SKIPPED_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...textFiles(path));
    } else if (entry.isFile() && !lstatSync(path).isSymbolicLink()) {
      if (!BINARY_EXTENSIONS.has(extensionOf(entry.name))) files.push(path);
    }
  }
  return files;
}

/** `path:line: text` for each line of a file that matches `pattern`. */
function hitsIn(path: string, pattern: RegExp): string[] {
  const bytes = readFileSync(path);
  if (isBinary(bytes)) return [];
  const name = relative(ROOT, path).split(sep).join('/');
  return bytes
    .toString('utf8')
    .split(/\r?\n/)
    .flatMap((line, i) =>
      pattern.test(line) ? [`${name}:${i + 1}: ${line.trim().slice(0, 160)}`] : [],
    );
}

describe('the old brand is gone (TB-01)', () => {
  it('builds its pattern without spelling the brand in this file', () => {
    const self = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(OLD_BRAND.test(self)).toBe(false);
    expect(OLD_BRAND.test('An Old Brand: T-A-T-V-A'.replaceAll('-', ''))).toBe(true);
  });

  it('finds no file or line in the repository that names it', { timeout: 120_000 }, () => {
    const hits = textFiles(ROOT).flatMap((path) => hitsIn(path, OLD_BRAND));
    expect(hits, `${hits.length} lines name the old brand:\n${hits.join('\n')}`).toEqual([]);
  });
});

describe('the product stands on its own (TB-01)', () => {
  it('builds its pattern without spelling the words in this file', () => {
    const self = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(COMPARISON.test(self)).toBe(false);
    expect(COMPARISON.test(['route par', 'ity'].join(''))).toBe(true);
    expect(COMPARISON.test(['the fo', 'rk plan'].join(''))).toBe(true);
    expect(COMPARISON.test('a forklift on a paved road')).toBe(false);
  });

  it(
    'finds no line that compares it with, or derives it from, another product',
    {
      timeout: 120_000,
    },
    () => {
      const hits = textFiles(ROOT).flatMap((path) => hitsIn(path, COMPARISON));
      expect(hits, `${hits.length} lines compare the product:\n${hits.join('\n')}`).toEqual([]);
    },
  );
});
