// Why an estimator has no price (lib/estimate.ts), by core-api's code.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libEstimateErrors = defineCatalogue('libEstimateErrors', {
  en: {
    QUANTITY_OUT_OF_RANGE: 'That quantity is outside what this package covers.',
    QUANTITY_INVALID: 'Give the quantity as a number, with at most two decimals.',
    PACKAGE_NOT_OFFERED: 'This package is not offered in that city yet.',
    NOT_FOUND: 'That package is no longer offered.',
    UNAVAILABLE: 'Prices are unavailable for a moment; try again, or ask us to call.',
  },
  hi: {
    QUANTITY_OUT_OF_RANGE: 'वह मात्रा इस पैकेज की सीमा से बाहर है।',
    QUANTITY_INVALID: 'मात्रा संख्या में दें, ज़्यादा से ज़्यादा दो दशमलव तक।',
    PACKAGE_NOT_OFFERED: 'यह पैकेज अभी उस शहर में उपलब्ध नहीं है।',
    NOT_FOUND: 'वह पैकेज अब उपलब्ध नहीं है।',
    UNAVAILABLE:
      'कीमतें कुछ देर के लिए उपलब्ध नहीं हैं; फिर से कोशिश करें, या हमसे कॉल करने को कहें।',
  },
  kn: {
    QUANTITY_OUT_OF_RANGE: 'ಆ ಪ್ರಮಾಣ ಈ ಪ್ಯಾಕೇಜ್‌ನ ವ್ಯಾಪ್ತಿಯ ಹೊರಗಿದೆ.',
    QUANTITY_INVALID: 'ಪ್ರಮಾಣವನ್ನು ಸಂಖ್ಯೆಯಲ್ಲಿ ನೀಡಿ, ಗರಿಷ್ಠ ಎರಡು ದಶಮಾಂಶಗಳೊಂದಿಗೆ.',
    PACKAGE_NOT_OFFERED: 'ಈ ಪ್ಯಾಕೇಜ್ ಇನ್ನೂ ಆ ನಗರದಲ್ಲಿ ಲಭ್ಯವಿಲ್ಲ.',
    NOT_FOUND: 'ಆ ಪ್ಯಾಕೇಜ್ ಇನ್ನು ಲಭ್ಯವಿಲ್ಲ.',
    UNAVAILABLE: 'ಬೆಲೆಗಳು ಸ್ವಲ್ಪ ಸಮಯ ಲಭ್ಯವಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ, ಅಥವಾ ನಮಗೆ ಕರೆ ಮಾಡಲು ಹೇಳಿ.',
  },
});
