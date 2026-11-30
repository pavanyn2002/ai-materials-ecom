// The project's payment plan in words (lib/account/payment-plan.ts): its note, days.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountPaymentPlan = defineCatalogue('libAccountPaymentPlan', {
  en: {
    'note.project':
      'We set this payment plan for your project. It is the same whichever quote you accept; the last milestone is the handover.',
    'note.service':
      'This is our standard payment plan for this service. It is the same whichever quote you accept; the last milestone is the handover.',
    days: '{n, plural, one {# day} other {# days}}',
  },
  hi: {
    'note.project':
      'हमने आपके प्रोजेक्ट के लिए यह भुगतान योजना तय की है। आप कोई भी कोटेशन स्वीकार करें, यह वही रहती है; आखिरी माइलस्टोन हैंडओवर है।',
    'note.service':
      'यह इस सेवा के लिए हमारी मानक भुगतान योजना है। आप कोई भी कोटेशन स्वीकार करें, यह वही रहती है; आखिरी माइलस्टोन हैंडओवर है।',
    days: '{n, plural, one {# दिन} other {# दिन}}',
  },
  kn: {
    'note.project':
      'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗಾಗಿ ನಾವು ಈ ಪಾವತಿ ಯೋಜನೆಯನ್ನು ನಿಗದಿಪಡಿಸಿದ್ದೇವೆ. ನೀವು ಯಾವ ಕೊಟೇಶನ್ ಒಪ್ಪಿಕೊಂಡರೂ ಇದು ಒಂದೇ ಆಗಿರುತ್ತದೆ; ಕೊನೆಯ ಮೈಲ್‌ಸ್ಟೋನ್ ಹಸ್ತಾಂತರ.',
    'note.service':
      'ಇದು ಈ ಸೇವೆಗಾಗಿ ನಮ್ಮ ಪ್ರಮಾಣಿತ ಪಾವತಿ ಯೋಜನೆ. ನೀವು ಯಾವ ಕೊಟೇಶನ್ ಒಪ್ಪಿಕೊಂಡರೂ ಇದು ಒಂದೇ ಆಗಿರುತ್ತದೆ; ಕೊನೆಯ ಮೈಲ್‌ಸ್ಟೋನ್ ಹಸ್ತಾಂತರ.',
    days: '{n, plural, one {# ದಿನ} other {# ದಿನಗಳು}}',
  },
});
