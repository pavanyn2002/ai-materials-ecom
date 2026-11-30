// What the sample forms come back with (lib/storefront/samples.ts), by code.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopSampleNotices = defineCatalogue('libShopSampleNotices', {
  en: {
    sample_added: 'In your sample box. It is delivered free with your order.',
    sample_removed: 'Removed from your sample box.',
    sample_failed: 'We could not change your sample box; try again.',
    SAMPLE_NOT_OFFERED: 'No seller offers a sample of this for your city now.',
    SAMPLE_OWN_SELLER:
      'You belong to the seller of this sample, so it cannot go in your box; samples are for customers of other sellers.',
    SAMPLE_LIMIT: 'Your sample box holds {max} samples. Check out, or remove one first.',
  },
  hi: {
    sample_added: 'आपके सैंपल बॉक्स में है। यह आपके ऑर्डर के साथ मुफ़्त डिलीवर होता है।',
    sample_removed: 'आपके सैंपल बॉक्स से हटा दिया गया।',
    sample_failed: 'हम आपका सैंपल बॉक्स नहीं बदल सके; फिर से कोशिश करें।',
    SAMPLE_NOT_OFFERED: 'अभी कोई विक्रेता आपके शहर के लिए इसका सैंपल नहीं देता।',
    SAMPLE_OWN_SELLER:
      'आप इस सैंपल के विक्रेता से जुड़े हैं, इसलिए यह आपके बॉक्स में नहीं जा सकता; सैंपल दूसरे विक्रेताओं के ग्राहकों के लिए हैं।',
    SAMPLE_LIMIT: 'आपके सैंपल बॉक्स में {max} सैंपल आते हैं। चेकआउट करें, या पहले एक हटाएँ।',
  },
  kn: {
    sample_added: 'ನಿಮ್ಮ ಮಾದರಿ ಪೆಟ್ಟಿಗೆಯಲ್ಲಿದೆ. ಇದು ನಿಮ್ಮ ಆರ್ಡರ್‌ನೊಂದಿಗೆ ಉಚಿತವಾಗಿ ತಲುಪುತ್ತದೆ.',
    sample_removed: 'ನಿಮ್ಮ ಮಾದರಿ ಪೆಟ್ಟಿಗೆಯಿಂದ ತೆಗೆದುಹಾಕಲಾಗಿದೆ.',
    sample_failed: 'ನಿಮ್ಮ ಮಾದರಿ ಪೆಟ್ಟಿಗೆ ಬದಲಾಯಿಸಲು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    SAMPLE_NOT_OFFERED: 'ಈಗ ಯಾವುದೇ ಮಾರಾಟಗಾರರು ನಿಮ್ಮ ನಗರಕ್ಕೆ ಇದರ ಮಾದರಿ ನೀಡುತ್ತಿಲ್ಲ.',
    SAMPLE_OWN_SELLER:
      'ನೀವು ಈ ಮಾದರಿಯ ಮಾರಾಟಗಾರರ ಸದಸ್ಯರು, ಆದ್ದರಿಂದ ಇದು ನಿಮ್ಮ ಪೆಟ್ಟಿಗೆಗೆ ಹೋಗಲು ಸಾಧ್ಯವಿಲ್ಲ; ಮಾದರಿಗಳು ಇತರ ಮಾರಾಟಗಾರರ ಗ್ರಾಹಕರಿಗಾಗಿ.',
    SAMPLE_LIMIT:
      'ನಿಮ್ಮ ಮಾದರಿ ಪೆಟ್ಟಿಗೆಯಲ್ಲಿ {max} ಮಾದರಿಗಳು ಹಿಡಿಯುತ್ತವೆ. ಚೆಕ್‌ಔಟ್ ಮಾಡಿ, ಅಥವಾ ಮೊದಲು ಒಂದನ್ನು ತೆಗೆದುಹಾಕಿ.',
  },
});
