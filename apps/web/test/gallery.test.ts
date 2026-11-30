// A gallery shows only while its customer's consent is active (compliance.md K6): Projects is asked
// by the opaque consent id, a minute's cache at most; no id, or a malformed one, never shows; an
// answer that is not an answer is an error, never a page shown without consent.
import { describe, expect, it } from 'vitest';
import { CONSENT_TTL_SECONDS, galleryConsentActive } from '../src/lib/gallery';

const API = 'http://core-api.test';
const PGC = 'pgc_01M4T000000000000000000001';

function answering(status: number, body: unknown) {
  const seen: { url: string; init: unknown }[] = [];
  const fetchImpl = async (url: string, init?: unknown) => {
    seen.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  };
  return { seen, fetchImpl };
}

describe('gallery consent (K6)', () => {
  it('asks Projects by the consent id, reusing the answer for a minute', async () => {
    const yes = answering(200, { active: true });
    expect(await galleryConsentActive(API, PGC, yes.fetchImpl)).toBe(true);
    expect(yes.seen).toEqual([
      {
        url: `${API}/v1/public/gallery-consents/${PGC}`,
        init: { next: { revalidate: CONSENT_TTL_SECONDS } },
      },
    ]);
    expect(await galleryConsentActive(API, PGC, answering(200, { active: false }).fetchImpl)).toBe(
      false,
    );
  });

  it('never shows a gallery without a consent id, and fails rather than guess', async () => {
    const yes = answering(200, { active: true });
    expect(await galleryConsentActive(API, null, yes.fetchImpl)).toBe(false);
    expect(await galleryConsentActive(API, 'cns_x', yes.fetchImpl)).toBe(false);
    expect(yes.seen).toEqual([]);
    await expect(galleryConsentActive(API, PGC, answering(503, {}).fetchImpl)).rejects.toThrow(
      /503/,
    );
  });
});
