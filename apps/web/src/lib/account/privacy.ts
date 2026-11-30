// The customer's privacy page (docs/design/compliance.md §6, K5): what Identity recorded, in plain
// words. Identity stays the authority; this only reads its consent list.
import type { IdentityPaths } from '@platform/contracts/clients/identity';
import { PRIVACY_NOTICE_VERSION } from '@platform/contracts/policies';

type Consents =
  IdentityPaths['/v1/me/consents']['get']['responses'][200]['content']['application/json']['consents'];

export interface PrivacyFacts {
  /** The privacy notice the account was opened under, and when. */
  notice: { version: string; givenAt: string } | null;
  /** Whether a newer notice applies than the one agreed to. */
  noticeChanged: boolean;
  marketing: { granted: boolean; at: string | null };
  /** Counting what they search and view in the shop (storefront.md SF9). */
  analytics: { granted: boolean; at: string | null };
  /** Boards and delivered orders shaping their style (style-quiz.md ST3). */
  personalisation: { granted: boolean; at: string | null };
}

export function privacyFacts(consents: Consents): PrivacyFacts {
  const account = consents.find((c) => c.purpose === 'account');
  const choice = (purpose: string) => {
    const found = consents.find((c) => c.purpose === purpose);
    return {
      granted: found?.granted ?? false,
      at: (found?.granted ? found.givenAt : found?.withdrawnAt) ?? null,
    };
  };
  const notice =
    account?.noticeVersion && account.givenAt
      ? { version: account.noticeVersion, givenAt: account.givenAt }
      : null;
  return {
    notice,
    noticeChanged: notice !== null && notice.version !== PRIVACY_NOTICE_VERSION,
    marketing: choice('marketing'),
    analytics: choice('analytics'),
    personalisation: choice('personalisation'),
  };
}
