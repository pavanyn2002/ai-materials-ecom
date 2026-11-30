// The cookie lifetimes the proxy sets (docs/design/configuration.md §10 S3, C7; R2-74): the public
// settings `privacy.cookies.*`, which the privacy notice states. The proxy runs before every page,
// so it never waits on core-api: it answers from the values held and reads them again in the
// background once a minute. Until the first answer, and whenever core-api cannot give one, the
// shipped lifetimes stand (C6).
import { PUBLIC_SETTING_DEFAULTS, type PublicSettings } from './public-settings';

export type CookieDays = Pick<PublicSettings, 'attributionCookieDays' | 'referralCookieDays'>;

/** §4: the apps read the public settings again every 60 seconds. */
const READ_EVERY_MS = 60_000;

const shipped = (): CookieDays => ({
  attributionCookieDays: PUBLIC_SETTING_DEFAULTS.attributionCookieDays,
  referralCookieDays: PUBLIC_SETTING_DEFAULTS.referralCookieDays,
});

/** The lifetimes held, starting a background read when they are a minute old. */
export function createCookieDays(
  read: () => Promise<PublicSettings>,
  now: () => number = Date.now,
): () => CookieDays {
  let held = shipped();
  let readAt = Number.NEGATIVE_INFINITY;
  let reading = false;
  return () => {
    if (!reading && now() - readAt >= READ_EVERY_MS) {
      reading = true;
      readAt = now();
      read()
        .then((s) => {
          held = {
            attributionCookieDays: s.attributionCookieDays,
            referralCookieDays: s.referralCookieDays,
          };
        })
        // Not configured or not answering: the values held stand.
        .catch(() => undefined)
        .finally(() => {
          reading = false;
        });
    }
    return held;
  };
}
