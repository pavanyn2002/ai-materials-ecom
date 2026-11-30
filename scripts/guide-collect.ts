// The product guide's captures (docs/guide), gathered from every app's Playwright results
// (apps/<app>/test-results/guide/<app>/<flow>/: JPEGs and steps.jsonl, written by @brand/site-ui's
// guideStep) into one folder: the images under <out>/<app>/<flow>/, `guide.json` listing every
// flow's steps in order, and `index.html` showing them for review. A step captured twice (a retry)
// keeps its last record.
//
//   pnpm guide:collect [out-dir]     (default gate-logs/guide; the gate's guide step runs it)
//
// Only the edition's apps (PLATFORM_EDITION or EDITION, docs/design/editions.md §7): an app the
// edition leaves out keeps an earlier run's captures, which are not this edition's guide.
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { partOn } from '../packages/kernel/src/edition';
import { specEdition } from '../packages/kernel/src/edition-specs';

const ROOT = resolve(import.meta.dirname, '..');
const EDITION = specEdition(process.env);
const APPS = (['web', 'pro', 'seller', 'ops', 'cms'] as const).filter(
  (app) =>
    (app !== 'pro' || partOn(EDITION, 'app.pro')) &&
    (app !== 'seller' || partOn(EDITION, 'app.seller')),
);

interface Step {
  app: string;
  flow: string;
  step: number;
  title: string;
  caption: string;
  route: string;
  file: string;
  width: number;
  height: number;
}

interface Flow {
  app: string;
  flow: string;
  steps: Step[];
}

const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

async function dirs(path: string): Promise<string[]> {
  if (!existsSync(path)) return [];
  const entries = await readdir(path, { withFileTypes: true });
  return entries.filter((e) => e.isDirectory()).map((e) => e.name);
}

/** One flow's steps from its steps.jsonl, last record per step number, in order. */
async function readFlow(dir: string): Promise<Step[]> {
  const path = join(dir, 'steps.jsonl');
  if (!existsSync(path)) return [];
  const byStep = new Map<number, Step>();
  for (const line of (await readFile(path, 'utf8')).split('\n')) {
    if (!line.trim()) continue;
    const step = JSON.parse(line) as Step;
    byStep.set(step.step, step);
  }
  return [...byStep.values()].sort((a, b) => a.step - b.step);
}

async function collect(outDir: string): Promise<Flow[]> {
  const flows: Flow[] = [];
  for (const app of APPS) {
    const base = join(ROOT, 'apps', app, 'test-results', 'guide', app);
    for (const flow of (await dirs(base)).sort()) {
      const steps = await readFlow(join(base, flow));
      if (steps.length === 0) continue;
      const target = join(outDir, app, flow);
      await mkdir(target, { recursive: true });
      for (const step of steps) {
        const from = join(base, flow, step.file);
        if (existsSync(from)) await copyFile(from, join(target, step.file));
      }
      flows.push({ app, flow, steps });
    }
  }
  return flows;
}

function html(flows: Flow[]): string {
  const sections = flows.map((f) => {
    const steps = f.steps
      .map(
        (s) =>
          `<figure><figcaption><strong>${s.step}. ${escape(s.title)}</strong> <code>${escape(s.route)}</code><br>${escape(s.caption)}</figcaption>` +
          `<a href="${f.app}/${f.flow}/${escape(s.file)}"><img src="${f.app}/${f.flow}/${escape(s.file)}" alt="${escape(s.title)}" loading="lazy"></a></figure>`,
      )
      .join('');
    return `<section><h2>${escape(f.app)}: ${escape(f.flow)}</h2><div class="row">${steps}</div></section>`;
  });
  const total = flows.reduce((n, f) => n + f.steps.length, 0);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Guide captures</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { margin: 0 auto; max-width: 110rem; padding: 1rem; }
  section { border-top: 1px solid #8884; padding-block: 1rem; }
  .row { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr)); gap: 1rem; }
  figure { margin: 0; min-width: 0; }
  figcaption { margin-bottom: .5rem; font-size: .9rem; }
  img { display: block; max-width: 100%; height: auto; border: 1px solid #8886; }
</style>
</head>
<body>
<h1>Guide captures</h1>
<p>${flows.length} flows, ${total} steps.</p>
${sections.join('\n')}
</body>
</html>
`;
}

async function main(): Promise<void> {
  const outDir = resolve(process.argv[2] ?? join(ROOT, 'gate-logs', 'guide'));
  await mkdir(outDir, { recursive: true });
  const flows = await collect(outDir);
  await writeFile(join(outDir, 'guide.json'), `${JSON.stringify(flows, null, 2)}\n`);
  await writeFile(join(outDir, 'index.html'), html(flows));
  const total = flows.reduce((n, f) => n + f.steps.length, 0);
  process.stdout.write(`guide: ${flows.length} flows, ${total} steps in ${outDir}\n`);
}

await main();
