// `pnpm tokens:build`: regenerates src/generated from the brand's theme seeds. Writing the same
// output again changes nothing, so running it twice is a no-op (R0-01 Verify).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { brand } from '@brand/config';
import { buildTokens, toCss, toTs } from '../src/build';
import { toDtcg } from '../src/dtcg';
import { printFor, toPrintTs } from '../src/print';
import { toTailwind } from '../src/tailwind';

const out = (name: string) => fileURLToPath(new URL(`../src/generated/${name}`, import.meta.url));
const tokens = buildTokens(brand.theme);
let changed = 0;
for (const [file, content] of [
  ['tokens.css', toCss(tokens)],
  ['tailwind.css', toTailwind()],
  ['theme.ts', toTs(tokens)],
  ['print.ts', toPrintTs(printFor(brand.theme))],
  ['tokens.json', toDtcg(tokens)],
] as const) {
  const path = out(file);
  let current = '';
  try {
    current = readFileSync(path, 'utf8');
  } catch {
    // First build.
  }
  if (current === content) continue;
  writeFileSync(path, content);
  changed += 1;
}
process.stdout.write(`tokens: ${changed === 0 ? 'up to date' : `${changed} file(s) written`}\n`);
