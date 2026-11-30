// What the sharer's list of shared carts says after an action (shared-carts.ts), by code.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopShareListNotices = defineCatalogue('libShopShareListNotices', {
  en: {
    revoked: 'Link revoked. Whoever has it now sees that it is not available.',
    failed: 'We could not change that link; try again.',
  },
  hi: {
    revoked: 'लिंक रद्द किया गया। जिसके पास यह है, उसे अब दिखता है कि यह उपलब्ध नहीं है।',
    failed: 'हम वह लिंक नहीं बदल सके; फिर से कोशिश करें।',
  },
  kn: {
    revoked: 'ಲಿಂಕ್ ರದ್ದುಗೊಳಿಸಲಾಗಿದೆ. ಅದನ್ನು ಹೊಂದಿರುವವರು ಈಗ ಅದು ಲಭ್ಯವಿಲ್ಲ ಎಂದು ನೋಡುತ್ತಾರೆ.',
    failed: 'ಆ ಲಿಂಕ್ ಬದಲಾಯಿಸಲು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  },
});
