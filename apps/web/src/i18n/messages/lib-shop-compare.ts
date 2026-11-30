// Compare in words (lib/storefront/compare.ts): why the tray refused a variant, the net quantity row.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopCompare = defineCatalogue('libShopCompare', {
  en: {
    full: 'Compare holds {max} at a time. Remove one to add this.',
    other_category: 'Compare holds one kind of product at a time.',
    already: 'This is already in your comparison.',
    netQuantity: 'Net quantity',
  },
  hi: {
    full: 'तुलना में एक बार में {max} रखे जा सकते हैं। इसे जोड़ने के लिए एक हटाएँ।',
    other_category: 'तुलना में एक बार में एक ही तरह का उत्पाद रखा जा सकता है।',
    already: 'यह पहले से आपकी तुलना में है।',
    netQuantity: 'शुद्ध मात्रा',
  },
  kn: {
    full: 'ಹೋಲಿಕೆಯಲ್ಲಿ ಒಮ್ಮೆಗೆ {max} ಇರಿಸಬಹುದು. ಇದನ್ನು ಸೇರಿಸಲು ಒಂದನ್ನು ತೆಗೆದುಹಾಕಿ.',
    other_category: 'ಹೋಲಿಕೆಯಲ್ಲಿ ಒಮ್ಮೆಗೆ ಒಂದೇ ಬಗೆಯ ಉತ್ಪನ್ನ ಇರಿಸಬಹುದು.',
    already: 'ಇದು ಈಗಾಗಲೇ ನಿಮ್ಮ ಹೋಲಿಕೆಯಲ್ಲಿದೆ.',
    netQuantity: 'ನಿವ್ವಳ ಪ್ರಮಾಣ',
  },
});
