// `node scripts/bundle.mjs <target> <outdir>` (R0-12): bundles a service, or the operator tools,
// into plain ESM files for its container image, so the image runs `node` with no TypeScript
// loader, package manager or node_modules. Migrations are copied next to the bundle:
// migrate.ts reads `../migrations` relative to itself, which holds in `<outdir>/dist`.
import { cpSync, existsSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

/** Entry points per image: the server, the migration runner, and one-off task scripts. */
const TARGETS = {
  identity: ['server', 'migrate', 'create-staff', 'create-service-client'],
  'core-api': ['server', 'migrate', 'seed-templates', 'seed-demo'],
  comms: ['server', 'migrate'],
  payments: ['server', 'migrate'],
  workers: ['server'],
  tools: ['provision-database', 'provision-service-clients'],
};

/** Packages a target loads at runtime instead of from the bundle. */
const NATIVE = { workers: ['sharp', 'playwright-core'] };

const [target, outdir] = process.argv.slice(2);
const entries = TARGETS[target];
if (!entries || !outdir) {
  process.stderr.write(
    `usage: node scripts/bundle.mjs <${Object.keys(TARGETS).join('|')}> <outdir>\n`,
  );
  process.exit(2);
}
const sourceDir = target === 'tools' ? 'scripts' : `services/${target}/src`;

rmSync(outdir, { recursive: true, force: true });
await build({
  entryPoints: Object.fromEntries(entries.map((name) => [name, `${sourceDir}/${name}.ts`])),
  outdir: `${outdir}/dist`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  // Shared code between entry points goes into chunks instead of being repeated.
  splitting: true,
  // pg loads its optional native binding inside a try; it is not installed. sharp (native image
  // library) and playwright-core (drives Chromium) cannot be bundled: the workers image must
  // install them, plus Chromium, next to the bundle (R1-01; a deployment step, owned by the owner).
  external: ['pg-native', ...(NATIVE[target] ?? [])],
  // CommonJS dependencies expect these inside an ES module bundle.
  banner: {
    js: [
      "import { createRequire as __createRequire } from 'node:module';",
      "import { fileURLToPath as __fileURLToPath } from 'node:url';",
      "import { dirname as __pathDirname } from 'node:path';",
      'const require = __createRequire(import.meta.url);',
      'const __filename = __fileURLToPath(import.meta.url);',
      'const __dirname = __pathDirname(__filename);',
    ].join('\n'),
  },
  logLevel: 'warning',
});
const migrations = `services/${target}/migrations`;
if (existsSync(migrations)) cpSync(migrations, `${outdir}/migrations`, { recursive: true });
process.stdout.write(`bundled ${target}: ${entries.join(', ')}\n`);
