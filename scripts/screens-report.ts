// TF-UI-50's screens gallery (PRODUCT_PLAN.md §4, Phase F0-UI): each screen of
// scripts/screens.json at 390 and 1440 px, as the e2e suites captured it
// (apps/<app>/test-results/screens), on one HTML page for the owner's review. A missing capture is
// shown as missing, not skipped, and does not fail the report.
//
//   pnpm screens:report [out-dir]     (default gate-logs/screens; the gate runs it after e2e)
//
// Only the screens whose spec runs in the edition (PLATFORM_EDITION or EDITION,
// docs/design/editions.md §7): a spec tagged for a product or journey the edition leaves out takes
// no screen in it. Combined shows every screen.
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { specEdition, specsLeftOut } from '../packages/kernel/src/edition-specs';

const ROOT = resolve(import.meta.dirname, '..');
const LEFT_OUT = specsLeftOut(specEdition(process.env));
const WIDTHS = [390, 1440] as const;

interface Screen {
  app: string;
  name: string;
  route: string;
  spec: string;
}

const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

const fileOf = (s: Screen, width: number) => `${s.app}--${s.name}--${width}.png`;

/** Copies `from` into the report as `to` when it exists; the relative path, or null. */
async function take(from: string, outDir: string, to: string): Promise<string | null> {
  if (!existsSync(from)) return null;
  await mkdir(join(outDir, to, '..'), { recursive: true });
  await copyFile(from, join(outDir, to));
  return to;
}

function figure(width: number, src: string | null, missing: string): string {
  const caption = `${width} px`;
  const body = src
    ? `<a href="${escape(src)}"><img src="${escape(src)}" alt="${escape(caption)}" loading="lazy"></a>`
    : `<p class="missing">${escape(missing)}</p>`;
  return `<figure data-width="${width}"><figcaption>${escape(caption)}</figcaption>${body}</figure>`;
}

/** One screen's section, copying its captures into the report; how many it found. */
async function section(screen: Screen, outDir: string): Promise<{ html: string; found: number }> {
  const figures: string[] = [];
  let found = 0;
  for (const width of WIDTHS) {
    const file = fileOf(screen, width);
    const capture = await take(
      join(ROOT, 'apps', screen.app, 'test-results/screens', file),
      outDir,
      `captures/${file}`,
    );
    if (capture) found += 1;
    figures.push(figure(width, capture, `Not captured: ${screen.spec} did not reach it.`));
  }
  const html =
    `<section><h2>${escape(screen.app)} <code>${escape(screen.route)}</code></h2>` +
    `<p>Captured by <code>${escape(screen.spec)}</code>.</p>` +
    `<div class="row">${figures.join('')}</div></section>`;
  return { html, found };
}

function page(count: number, captured: number, total: number, sections: string[]): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Screens gallery</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { margin: 0 auto; max-width: 110rem; padding: 1rem; }
  section { border-top: 1px solid #8884; padding-block: 1rem; }
  .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: 1rem; margin-block: 1rem; }
  figure { margin: 0; min-width: 0; }
  figcaption { font-weight: 600; margin-bottom: .5rem; }
  img { display: block; max-width: 100%; height: auto; border: 1px solid #8886; }
  figure[data-width="390"] img { max-width: 390px; }
  .missing { padding: 2rem 1rem; border: 1px dashed #8888; }
</style>
</head>
<body>
<h1>Screens gallery (TF-UI-50)</h1>
<p>${count} screens at ${WIDTHS.join(' and ')} px: ${captured} of ${total} captured.</p>
${sections.join('\n')}
</body>
</html>
`;
}

async function main() {
  const outDir = resolve(ROOT, process.argv[2] ?? 'gate-logs/screens');
  const listed = JSON.parse(await readFile(join(ROOT, 'scripts/screens.json'), 'utf8')) as {
    screens: Screen[];
  };
  const runs = async (s: Screen) =>
    !LEFT_OUT || !LEFT_OUT.test(await readFile(join(ROOT, s.spec), 'utf8'));
  const kept = await Promise.all(listed.screens.map(runs));
  const manifest = { screens: listed.screens.filter((_, i) => kept[i]) };
  await mkdir(outDir, { recursive: true });
  const sections: string[] = [];
  let captured = 0;
  for (const screen of manifest.screens) {
    const { html, found } = await section(screen, outDir);
    sections.push(html);
    captured += found;
  }
  const total = manifest.screens.length * WIDTHS.length;
  await writeFile(
    join(outDir, 'index.html'),
    page(manifest.screens.length, captured, total, sections),
  );
  console.log(`screens report: ${join(outDir, 'index.html')} (${captured}/${total} captured)`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
