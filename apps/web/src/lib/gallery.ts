// A gallery shows only while its customer's consent is active (docs/design/compliance.md K6):
// Projects answers by the gallery's opaque consent id, at most a minute old, so a withdrawal takes
// the gallery off the site within a minute. A gallery without a consent id never shows.

/** How long Projects' answer may be reused. */
export const CONSENT_TTL_SECONDS = 60;
const CONSENT_ID = /^pgc_[0-9A-HJKMNP-TV-Z]{26}$/;

type Fetch = (input: string, init?: RequestInit & { next?: unknown }) => Promise<Response>;

export async function galleryConsentActive(
  coreApiUrl: string,
  consentRef: string | null | undefined,
  fetchImpl: Fetch = fetch,
): Promise<boolean> {
  if (!consentRef || !CONSENT_ID.test(consentRef)) return false;
  const res = await fetchImpl(
    new URL(`/v1/public/gallery-consents/${consentRef}`, coreApiUrl).toString(),
    { next: { revalidate: CONSENT_TTL_SECONDS } },
  );
  // Unsure is an error page, not a page shown without consent.
  if (!res.ok) throw new Error(`gallery consent answered ${res.status}`);
  return ((await res.json()) as { active?: unknown }).active === true;
}
