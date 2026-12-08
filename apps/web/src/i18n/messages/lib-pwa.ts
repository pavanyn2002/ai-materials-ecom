// The installable site's shortcuts (lib/pwa.ts), as the phone's launcher shows them.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libPwa = defineCatalogue('libPwa', {
  en: {
    projects: 'Your projects',
    orders: 'Your orders',
    jobs: 'Your jobs',
    quickJob: 'Book a quick job',
  },
  hi: {
    projects: 'आपके प्रोजेक्ट',
    orders: 'आपके ऑर्डर',
    jobs: 'आपके काम',
    quickJob: 'छोटा काम बुक करें',
  },
  kn: {
    projects: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗಳು',
    orders: 'ನಿಮ್ಮ ಆರ್ಡರ್‌ಗಳು',
    jobs: 'ನಿಮ್ಮ ಕೆಲಸಗಳು',
    quickJob: 'ಸಣ್ಣ ಕೆಲಸ ಬುಕ್ ಮಾಡಿ',
  },
});
