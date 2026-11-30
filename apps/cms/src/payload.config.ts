// The CMS's Payload config with its real dependencies (docs/design/content.md §6).
import { cachedStaff, identityStaff } from './auth/staff';
import { cmsConfig } from './build-config';
import { courseSyncUnavailable, growthCourseSync } from './hooks/courses';
import {
  consentNotYetAvailable,
  projectsConsent,
  publicGalleryConsent,
  webNotifier,
} from './hooks/publishing';
import { createEditionHolder, readEdition } from '@platform/kernel';
import { readEnv } from './lib/config';

const env = readEnv();

export default cmsConfig({
  env,
  fetchStaff: cachedStaff(identityStaff(env.IDENTITY_URL)),
  notify: webNotifier({
    webUrl: env.WEB_URL,
    secret: env.WEB_REVALIDATE_SECRET,
    onFailure: (error) =>
      process.stderr.write(
        `${JSON.stringify({ level: 'error', msg: 'cms.revalidate_failed', error: String(error) })}\n`,
      ),
  }),
  consent: env.CORE_API_URL ? projectsConsent(env.CORE_API_URL) : consentNotYetAvailable,
  // Without Projects to ask, the public never sees a gallery's photos.
  publicConsent: env.CORE_API_URL ? publicGalleryConsent(env.CORE_API_URL) : async () => false,
  // {Brand} Certified courses go to Growth when published (certification.md §6).
  courses: env.CORE_API_URL ? growthCourseSync(env.CORE_API_URL) : courseSyncUnavailable,
  // The edition (editions.md §4.4) from core-api's public settings, held and read again each
  // minute; Combined until it answers, and without core-api.
  edition: createEditionHolder(() => readEdition(env.CORE_API_URL)),
});
