// The edition in Seller Hub (editions.md §4.4, FE-03): Seller Hub runs only where Materials does,
// and its project orders only in Combined. Read from the public settings; Combined when it cannot be.
import { DEFAULT_EDITION, partOn } from '@platform/kernel';
import { describe, expect, it, vi } from 'vitest';
import { editionFromSettings } from '../src/lib/public-settings';

const CORE = 'http://core.test';
const answering = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe('the edition Seller Hub reads', () => {
  it('is the default edition (Combined: Seller Hub and its project orders on) when core-api fails or answers none', async () => {
    const down = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    for (const fetchImpl of [down, answering({}, 503), answering({ values: {} })]) {
      const { edition, parts } = await editionFromSettings(CORE, fetchImpl);
      expect(edition).toBe(DEFAULT_EDITION);
      for (const part of ['app.seller', 'link.projectMaterials'] as const) {
        expect(parts[part]).toBe(partOn(DEFAULT_EDITION, part));
      }
    }
  });

  it('keeps Seller Hub without project orders in Materials', async () => {
    const fetchImpl = answering({ values: {}, platform: { edition: 'materials' } });
    const { parts } = await editionFromSettings(CORE, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith('http://core.test/v1/settings/public', {
      next: { revalidate: 60 },
      signal: expect.any(AbortSignal),
    });
    expect(parts['app.seller']).toBe(true);
    expect(parts['link.projectMaterials']).toBe(false);
  });

  it('turns Seller Hub off in Projects', async () => {
    const { parts } = await editionFromSettings(
      CORE,
      answering({ platform: { edition: 'projects' } }),
    );
    expect(parts['app.seller']).toBe(false);
  });
});
