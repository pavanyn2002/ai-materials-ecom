// pnpm contracts:generate  -> export every service's OpenAPI document, then generate clients, and
//                             write the apps' i18n manifests from their catalogues (R3-34).
// pnpm contracts:check     -> the same, then fail if anything changed or appeared (stale contracts).
//
// In a product's tree (docs/design/editions.md §8) core-api's document and client stay the
// repository's, which the product ships: both commands check that every operation the tree's
// core-api serves is in that document unchanged, and keep it; the other services' documents, the
// clients and the i18n manifests are generated and checked as in the repository, the manifests of
// the apps the tree has only (a manifest of an app it lacks fails both commands).
import { execFileSync, execSync } from 'node:child_process';
import {
  CORE_API_DOC,
  exportKeepingShipped,
  I18N_MANIFESTS,
  strayI18nManifests,
  treeEdition,
  unshipped,
} from './product-tree.mjs';

const GENERATED = [
  'packages/contracts/openapi',
  'packages/contracts/src/clients',
  'packages/contracts/src/i18n-manifests',
];
const mode = process.argv[2];

if (mode !== 'generate' && mode !== 'check') {
  console.error('usage: node scripts/contracts.mjs <generate|check>');
  process.exit(2);
}

// Fixed command strings only (no user input); a shell is needed on Windows to launch pnpm.cmd.
const run = (command) => execSync(command, { stdio: 'inherit' });

const missing = exportKeepingShipped(
  () => run('pnpm -r --if-present run openapi:export'),
  (shipped, served) => unshipped(shipped, served),
);
if (missing?.length) {
  console.error(
    `\nThis ${treeEdition()} tree's core-api serves operations its shipped ${CORE_API_DOC} lacks` +
      ` or states wider (editions.md §8: a product ships the repository's contracts; change` +
      ` the route there and cut again):\n  ${missing.join('\n  ')}`,
  );
  process.exit(1);
}
if (missing) {
  console.info(
    `contracts: the ${treeEdition()} tree serves only operations of the shipped core-api` +
      ` document, which stays the repository's (editions.md §8)`,
  );
}
run('pnpm --filter @platform/contracts run generate');
run('pnpm -r --if-present run i18n:manifest');
const stray = strayI18nManifests();
if (stray.length > 0) {
  console.error(
    `
The i18n manifests of ${stray.join(', ')} have no app in this tree: remove` +
      ` ${stray.map((app) => `${I18N_MANIFESTS}/${app}.ts`).join(', ')} and their import in` +
      ` packages/contracts/src/i18n-manifest.ts (packaging does it for a cut app).`,
  );
  process.exit(1);
}

if (mode === 'check') {
  const changed = execFileSync('git', ['status', '--porcelain', '--', ...GENERATED], {
    encoding: 'utf8',
  });
  if (changed.trim()) {
    console.error(`\nContracts are stale. Run \`pnpm contracts:generate\` and commit:\n${changed}`);
    process.exit(1);
  }
  console.info('contracts: up to date');
}
