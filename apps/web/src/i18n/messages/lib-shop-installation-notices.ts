// What the cart's installation forms come back with (lib/storefront/installation.ts), by code.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopInstallationNotices = defineCatalogue('libShopInstallationNotices', {
  en: {
    installation_added: 'Installation added. You choose its time once your goods are delivered.',
    installation_removed: 'Installation removed.',
    installation_failed: 'We could not change the installation; try again.',
    INSTALLATION_NOT_OFFERED: 'This item does not take installation.',
    INSTALLATION_LIMIT: 'Add installation to at most 5 items in one order.',
  },
  hi: {
    installation_added: 'इंस्टॉलेशन जोड़ा गया। सामान डिलीवर होने पर आप इसका समय चुनते हैं।',
    installation_removed: 'इंस्टॉलेशन हटा दिया गया।',
    installation_failed: 'हम इंस्टॉलेशन नहीं बदल सके; फिर से कोशिश करें।',
    INSTALLATION_NOT_OFFERED: 'इस चीज़ के साथ इंस्टॉलेशन नहीं मिलता।',
    INSTALLATION_LIMIT: 'एक ऑर्डर में ज़्यादा से ज़्यादा 5 चीज़ों में इंस्टॉलेशन जोड़ें।',
  },
  kn: {
    installation_added:
      'ಅಳವಡಿಕೆ ಸೇರಿಸಲಾಗಿದೆ. ನಿಮ್ಮ ಸಾಮಗ್ರಿಗಳು ತಲುಪಿದ ನಂತರ ನೀವು ಅದರ ಸಮಯ ಆರಿಸುತ್ತೀರಿ.',
    installation_removed: 'ಅಳವಡಿಕೆ ತೆಗೆದುಹಾಕಲಾಗಿದೆ.',
    installation_failed: 'ಅಳವಡಿಕೆಯನ್ನು ಬದಲಾಯಿಸಲು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    INSTALLATION_NOT_OFFERED: 'ಈ ವಸ್ತುವಿಗೆ ಅಳವಡಿಕೆ ಲಭ್ಯವಿಲ್ಲ.',
    INSTALLATION_LIMIT: 'ಒಂದು ಆರ್ಡರ್‌ನಲ್ಲಿ ಗರಿಷ್ಠ 5 ವಸ್ತುಗಳಿಗೆ ಅಳವಡಿಕೆ ಸೇರಿಸಿ.',
  },
});
