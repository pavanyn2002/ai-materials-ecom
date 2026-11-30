// pnpm authz:coverage — plan §5.1. Boots every service (an undeclared route or unknown
// permission stops the boot), then checks that every documented operation states its access
// rule and that public operations match the reviewed allow-list.
//
// In a product's tree (docs/design/editions.md §8) the allow-list is the repository's: an entry for
// a core-api operation the product does not serve at all (the other product's, cut) is passed over
// and counted; one it serves must still be public. The shipped core-api document is kept.
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { exportKeepingShipped, operations, treeEdition } from './product-tree.mjs';

const OPENAPI_DIR = 'packages/contracts/openapi';
const ALLOW_LIST = 'packages/contracts/public-operations.json';
/**
 * Staff routes about the caller only, open to any staff session. Approvals (adaptability.md §6.2):
 * one's own queue and requests, deciding a step and one's delegations; the service checks the
 * step's approvers, the coded floors and the policy's constraints for each, so a permission would
 * only duplicate it. Automations' Ops task queue (§6.3): the service lists and closes only the
 * tasks named to the caller or to a permission they hold, so a task for any permission reaches
 * its holders.
 */
const SELF_SERVICE = [
  'identity GET /admin/me',
  'core-api GET /admin/approvals/steps/mine',
  'core-api GET /admin/approvals/requests/mine',
  'core-api GET /admin/approvals/{id}',
  'core-api POST /admin/approvals/steps/{stepId}/decide',
  'core-api POST /admin/approvals/{id}/withdraw',
  'core-api GET /admin/approvals/delegations',
  'core-api POST /admin/approvals/delegations',
  'core-api POST /admin/approvals/delegations/{id}/revoke',
  'core-api GET /admin/ops-tasks',
  'core-api POST /admin/ops-tasks/{id}/done',
  'core-api POST /admin/ops-tasks/{id}/cancel',
];
const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'options', 'head', 'trace'];

/** Every service's exported document, by service; core-api's as this tree serves it. */
const readDocs = () =>
  new Map(
    readdirSync(OPENAPI_DIR)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => [
        f.slice(0, -'.json'.length),
        JSON.parse(readFileSync(`${OPENAPI_DIR}/${f}`, 'utf8')),
      ]),
  );
let docs;
try {
  docs =
    exportKeepingShipped(
      () => execSync('pnpm -r --if-present run openapi:export', { stdio: 'inherit' }),
      readDocs,
    ) ?? readDocs();
} catch {
  console.error('\nauthz: a service failed to boot. Look above for a route without config.auth.');
  process.exit(1);
}

const undocumented = [];
const publicOps = [];
const unscopedAdmin = [];
for (const [service, doc] of docs) {
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    for (const method of METHODS) {
      const op = item[method];
      if (!op) continue;
      const name = `${service} ${method.toUpperCase()} ${path}`;
      if (!Array.isArray(op.security)) undocumented.push(name);
      else if (op.security.length === 0) publicOps.push(name);
      // Ops' routes name a permission, never only "signed in" (ops-operations.md O1).
      else if (
        path.startsWith('/admin') &&
        !SELF_SERVICE.includes(name) &&
        !op.security.some((s) => Object.values(s).flat().length)
      )
        unscopedAdmin.push(name);
    }
  }
}

const allowed = JSON.parse(readFileSync(ALLOW_LIST, 'utf8'));
const added = publicOps.filter((op) => !allowed.includes(op));
// A product's tree: the core-api operations it does not serve at all are the other product's.
const served = operations(docs.get('core-api') ?? {});
const notServed = (op) => op.startsWith('core-api ') && !served.has(op.slice('core-api '.length));
const cut =
  treeEdition() === 'combined'
    ? []
    : allowed.filter((op) => !publicOps.includes(op) && notServed(op));
const removed = allowed.filter((op) => !publicOps.includes(op) && !cut.includes(op));

let failed = false;
if (unscopedAdmin.length) {
  failed = true;
  console.error(
    `\nauthz: /admin operations that do not name a permission:\n  ${unscopedAdmin.join('\n  ')}`,
  );
}
if (undocumented.length) {
  failed = true;
  console.error(
    `\nauthz: operations without a documented access rule:\n  ${undocumented.join('\n  ')}`,
  );
}
if (added.length || removed.length) {
  failed = true;
  console.error(
    `\nauthz: public operations differ from ${ALLOW_LIST}. Update it in the same pull request so the change is reviewed.` +
      (added.length ? `\n  newly public:\n    ${added.join('\n    ')}` : '') +
      (removed.length ? `\n  no longer public:\n    ${removed.join('\n    ')}` : ''),
  );
}
if (failed) process.exit(1);
console.info(
  `authz: ${publicOps.length} public operation(s), all on the allow-list; every route declares auth; every /admin route names a permission` +
    (cut.length
      ? `; ${cut.length} allow-listed core-api operation(s) not served by this ${treeEdition()} tree (editions.md §8)`
      : ''),
);
