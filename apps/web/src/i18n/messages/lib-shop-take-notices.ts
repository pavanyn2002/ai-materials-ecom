// What a shared cart's page says after a take that did not go through (shared-carts.ts), by code.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopTakeNotices = defineCatalogue('libShopTakeNotices', {
  en: {
    failed: 'We could not add these to your cart; try again.',
  },
  hi: {
    failed: 'हम इन्हें आपके कार्ट में नहीं जोड़ सके; फिर से कोशिश करें।',
  },
  kn: {
    failed: 'ಇವುಗಳನ್ನು ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ ಸೇರಿಸಲು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  },
});
