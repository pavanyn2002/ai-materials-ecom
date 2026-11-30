// Every top-level page of the site is a reserved slug, so the CMS can never publish a city or a
// page that takes its path (public-site.md §4; content.md). The list in contracts is hand-written,
// so this keeps it in step with the app's routes.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { RESERVED_SLUGS } from '@platform/contracts/content';
import { ALIAS_REDIRECTS } from '../next.config';
import { describe, expect, it } from 'vitest';

const APP = join(__dirname, '..', 'src', 'app');

/** Whether a folder serves a page or a route handler, at any depth (a folder of actions does not). */
const serves = (dir: string): boolean =>
  readdirSync(dir).some((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? serves(path) : /^(page|route).tsx?$/.test(name);
  });

/** The app's top-level route segments: folders that serve, less route groups and dynamic segments. */
const topLevelRoutes = () =>
  readdirSync(APP).filter((name) => {
    const path = join(APP, name);
    return (
      statSync(path).isDirectory() && !name.startsWith('(') && !name.startsWith('[') && serves(path)
    );
  });

describe('reserved slugs', () => {
  it('reserve every top-level page of the site', () => {
    const reserved = new Set<string>(RESERVED_SLUGS);
    expect(topLevelRoutes().filter((route) => !reserved.has(route))).toEqual([]);
  });

  it('reserve the alternative addresses, which redirect to the pages that serve them (TF-UI-10)', () => {
    const reserved = new Set<string>(RESERVED_SLUGS);
    const sources = ALIAS_REDIRECTS.map((redirect) => redirect.source.slice(1));
    expect(sources.filter((source) => !reserved.has(source))).toEqual([]);
    expect(sources.every((source) => !source.includes('/'))).toBe(true);
  });
});
