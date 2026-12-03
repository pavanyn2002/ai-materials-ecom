// A product's tree (docs/design/editions.md §8) ships the repository's core-api contract: the
// OpenAPI document and client of every operation, the other product's included (they answer
// FEATURE_OFF), until shared screens stop calling the other product's routes. Its own core-api
// serves fewer routes, so `contracts:check` and `authz:coverage` read the document it exports
// against the shipped one: every operation it serves must be in the shipped document, the same or
// narrower (a list of values without the other product's, as custom fields' record types), and
// the shipped document is put back after each export.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

export const CORE_API_DOC = 'packages/contracts/openapi/core-api.json';
const EDITION_TS = 'packages/kernel/src/edition.ts';
export const I18N_MANIFESTS = 'packages/contracts/src/i18n-manifests';
const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'options', 'head', 'trace'];

/**
 * The tree's default edition: `combined` in the repository, the product in a product's tree
 * (packaging rewrites `DEFAULT_EDITION`, editions.md §8).
 */
export function treeEdition() {
  const found = /DEFAULT_EDITION: Edition = '(\w+)'/.exec(readFileSync(EDITION_TS, 'utf8'));
  return found?.[1] ?? 'combined';
}

/** A document's operations by `METHOD /path`. */
export function operations(doc) {
  const ops = new Map();
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    for (const method of METHODS) {
      if (item[method]) ops.set(`${method.toUpperCase()} ${path}`, item[method]);
    }
  }
  return ops;
}

/**
 * Whether a served schema is the shipped one or narrower: the same everywhere, except that an
 * `enum` may leave values out (the other product's, cut with its code).
 */
export function narrows(shipped, served, key = '') {
  if (key === 'enum' && Array.isArray(shipped) && Array.isArray(served)) {
    return served.every((value) => shipped.includes(value));
  }
  if (typeof shipped !== 'object' || typeof served !== 'object' || !shipped || !served) {
    return shipped === served;
  }
  if (Array.isArray(shipped) !== Array.isArray(served)) return false;
  const keys = Object.keys(served);
  if (keys.length !== Object.keys(shipped).length) return false;
  return keys.every((k) => Object.hasOwn(shipped, k) && narrows(shipped[k], served[k], k));
}

/** The operations this tree serves that the shipped document lacks or states wider. */
export function unshipped(shippedDoc, servedDoc) {
  const shipped = operations(shippedDoc);
  return [...operations(servedDoc)]
    .filter(([name, op]) => !shipped.has(name) || !narrows(shipped.get(name), op))
    .map(([name]) => (shipped.has(name) ? `${name} (differs)` : name));
}

/**
 * In a product's tree, runs `exportAll` (which rewrites core-api's document from this tree's
 * routes), hands `inspect` the shipped and the served documents, puts the shipped one back and
 * returns what `inspect` returned. In the repository it only runs `exportAll` (and returns
 * undefined). `inspect` must not exit the process: the shipped document goes back after it.
 */
export function exportKeepingShipped(exportAll, inspect) {
  if (treeEdition() === 'combined') {
    exportAll();
    return undefined;
  }
  const shipped = readFileSync(CORE_API_DOC, 'utf8');
  try {
    exportAll();
    return inspect(JSON.parse(shipped), JSON.parse(readFileSync(CORE_API_DOC, 'utf8')));
  } finally {
    writeFileSync(CORE_API_DOC, shipped);
  }
}

/**
 * The generated i18n manifests whose app is not in this tree (`apps/<app>/scripts/i18n-manifest.ts`
 * writes `<app>.ts`): none in the repository; in a product's tree the packaging removes the cut
 * app's (Pro's in Materials), so a manifest left over is one nothing regenerates or checks.
 */
export function strayI18nManifests(
  dir = I18N_MANIFESTS,
  hasApp = (app) => existsSync(`apps/${app}/scripts/i18n-manifest.ts`),
) {
  return readdirSync(dir)
    .filter((file) => file.endsWith('.ts'))
    .map((file) => file.slice(0, -3))
    .filter((app) => !hasApp(app));
}
