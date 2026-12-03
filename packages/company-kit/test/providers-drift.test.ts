// The kit's provider table is the services' own: each `*_PROVIDER` a service's config.ts declares,
// with the same values, is in PROVIDER_VARIABLES, and nothing else is. A service the tree does not
// have (a product cut) is skipped.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROVIDER_VARIABLES } from '../src/index';
import { ROOT } from './fixtures';

const DECLARED = /\b([A-Z_]+_PROVIDER): z\.enum\(\[([^\]]*)\]\)/g;

function declaredBy(service: string): Record<string, string[]> | null {
  const path = resolve(ROOT, 'services', service, 'src/config.ts');
  if (!existsSync(path)) return null;
  const source = readFileSync(path, 'utf8');
  return Object.fromEntries(
    [...source.matchAll(DECLARED)].map((m) => [
      m[1]!,
      [...m[2]!.matchAll(/'([^']+)'/g)].map((v) => v[1]!),
    ]),
  );
}

describe('the provider table', () => {
  const services = [...new Set(Object.values(PROVIDER_VARIABLES).map((v) => v.service))];

  it.each(services)('holds every provider %s declares, with its values', (service) => {
    const declared = declaredBy(service);
    if (!declared) return;
    const ours = Object.fromEntries(
      Object.entries(PROVIDER_VARIABLES)
        .filter(([, v]) => v.service === service)
        .map(([key, v]) => [key, [...v.values]]),
    );
    expect(ours).toEqual(declared);
  });

  it('names stand-ins only among the values', () => {
    for (const variable of Object.values(PROVIDER_VARIABLES)) {
      expect(variable.values).toEqual(expect.arrayContaining([...variable.standIns]));
    }
  });
});
