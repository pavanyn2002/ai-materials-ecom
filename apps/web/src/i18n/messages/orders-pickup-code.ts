// A new code for a store pickup (components/account/pickup-code.tsx and its server action).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const ordersPickupCode = defineCatalogue('ordersPickupCode', {
  en: {
    newCode: 'Your new code for the counter:',
    shownOnceLast:
      'We show it once: note it now. The earlier code no longer works. This was the last new code for this order.',
    shownOnceMore:
      'We show it once: note it now. The earlier code no longer works. {n} more can be asked for.',
    making: 'Making a new code…',
    getNew: 'Get a new pickup code',
    codesLeft:
      'Lost the code, or it was locked? {n, plural, one {# new code} other {# new codes}} left.',
    signedOut: 'You were signed out; sign in again to get a new code.',
  },
  hi: {
    newCode: 'काउंटर के लिए आपका नया कोड:',
    shownOnceLast:
      'हम इसे एक ही बार दिखाते हैं: अभी नोट कर लें। पहले वाला कोड अब काम नहीं करता। इस ऑर्डर के लिए यह आखिरी नया कोड था।',
    shownOnceMore:
      'हम इसे एक ही बार दिखाते हैं: अभी नोट कर लें। पहले वाला कोड अब काम नहीं करता। {n} और माँगे जा सकते हैं।',
    making: 'नया कोड बन रहा है…',
    getNew: 'नया पिकअप कोड पाएँ',
    codesLeft: 'कोड खो गया, या लॉक हो गया? {n, plural, one {# नया कोड} other {# नए कोड}} बाकी हैं।',
    signedOut: 'आप साइन आउट हो गए थे; नया कोड पाने के लिए फिर से साइन इन करें।',
  },
  kn: {
    newCode: 'ಕೌಂಟರ್‌ಗಾಗಿ ನಿಮ್ಮ ಹೊಸ ಕೋಡ್:',
    shownOnceLast:
      'ನಾವು ಇದನ್ನು ಒಮ್ಮೆ ಮಾತ್ರ ತೋರಿಸುತ್ತೇವೆ: ಈಗಲೇ ಬರೆದುಕೊಳ್ಳಿ. ಹಿಂದಿನ ಕೋಡ್ ಇನ್ನು ಕೆಲಸ ಮಾಡುವುದಿಲ್ಲ. ಈ ಆರ್ಡರ್‌ಗೆ ಇದು ಕೊನೆಯ ಹೊಸ ಕೋಡ್.',
    shownOnceMore:
      'ನಾವು ಇದನ್ನು ಒಮ್ಮೆ ಮಾತ್ರ ತೋರಿಸುತ್ತೇವೆ: ಈಗಲೇ ಬರೆದುಕೊಳ್ಳಿ. ಹಿಂದಿನ ಕೋಡ್ ಇನ್ನು ಕೆಲಸ ಮಾಡುವುದಿಲ್ಲ. ಇನ್ನೂ {n} ಕೇಳಬಹುದು.',
    making: 'ಹೊಸ ಕೋಡ್ ತಯಾರಾಗುತ್ತಿದೆ…',
    getNew: 'ಹೊಸ ಪಿಕಪ್ ಕೋಡ್ ಪಡೆಯಿರಿ',
    codesLeft:
      'ಕೋಡ್ ಕಳೆದುಹೋಯಿತೇ, ಅಥವಾ ಲಾಕ್ ಆಯಿತೇ? {n, plural, one {# ಹೊಸ ಕೋಡ್} other {# ಹೊಸ ಕೋಡ್‌ಗಳು}} ಉಳಿದಿವೆ.',
    signedOut: 'ನೀವು ಸೈನ್ ಔಟ್ ಆಗಿದ್ದೀರಿ; ಹೊಸ ಕೋಡ್ ಪಡೆಯಲು ಮತ್ತೆ ಸೈನ್ ಇನ್ ಮಾಡಿ.',
  },
});
