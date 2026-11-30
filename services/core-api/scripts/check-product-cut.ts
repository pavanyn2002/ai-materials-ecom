// The product cut check (editions.md §4.2, §8; E7): copies core-api's `src` beside it, deletes one
// product as packaging (FE-06) will — that product's modules, its builder (`src/editions/<product>.ts`
// and `src/editions/<product>/`) and the links between the products (`src/editions/both.ts`),
// keeping its `-off` file — and typechecks what is left, server.ts included.
//
//   pnpm exec tsx scripts/check-product-cut.ts materials   # cut Materials: the Projects product
//   pnpm exec tsx scripts/check-product-cut.ts projects    # cut Projects: the Materials product
//
// Exits non-zero with tsc's errors when the cut does not compile. Heavy (a full tsc): run it under
// the memory lock, one product at a time.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EDITION_PARTS, PRODUCTS, type PartOwner, type Product } from '@platform/kernel';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TSC = resolve(ROOT, '../../node_modules/typescript/bin/tsc');

/** The files a cut of `product` deletes, relative to `src`. */
export function cutPaths(product: Product, modules: readonly string[]): string[] {
  const owned = modules.filter(
    (module) => (EDITION_PARTS as Record<string, PartOwner>)[module] === product,
  );
  return [
    ...owned.map((module) => `modules/${module}`),
    `editions/${product}.ts`,
    `editions/${product}`,
    'editions/both.ts',
  ];
}

function check(product: Product): number {
  const dir = join(ROOT, `.cut-${product}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  try {
    cpSync(join(ROOT, 'src'), join(dir, 'src'), { recursive: true });
    const modules = Object.keys(EDITION_PARTS).filter((part) =>
      existsSync(join(dir, 'src', 'modules', part)),
    );
    for (const path of cutPaths(product, modules)) {
      rmSync(join(dir, 'src', path), { recursive: true, force: true });
    }
    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify({ extends: '../tsconfig.json', include: ['src'] }, null, 2),
    );
    const run = spawnSync(
      process.execPath,
      ['--max-old-space-size=8192', TSC, '--noEmit', '-p', join(dir, 'tsconfig.json')],
      { cwd: ROOT, encoding: 'utf8' },
    );
    const output = `${run.stdout}${run.stderr}`.trim();
    const errors = output.split('\n').filter((line) => /error TS\d+/.test(line)).length;
    process.stdout.write(
      errors === 0 && run.status === 0
        ? `cut ${product}: compiles\n`
        : `cut ${product}: ${errors} errors\n${output}\n`,
    );
    return run.status ?? 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const asked = process.argv.slice(2);
const products = asked.length > 0 ? asked : [...PRODUCTS];
for (const product of products) {
  if (!(PRODUCTS as readonly string[]).includes(product)) {
    process.stderr.write(`Not a product: ${product} (${PRODUCTS.join(', ')})\n`);
    process.exit(2);
  }
}
let failed = 0;
for (const product of products) if (check(product as Product) !== 0) failed += 1;
process.exit(failed === 0 ? 0 : 1);
