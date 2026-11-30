// The payment plan table beside the quotes (components/account/payment-plan).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsPaymentPlan = defineCatalogue('projectsPaymentPlan', {
  en: {
    title: 'Payment plan',
    caption: 'Payment plan, with each quote’s amounts',
    milestone: 'Milestone',
    share: 'Share',
    handover: 'Handover',
  },
  hi: {
    title: 'भुगतान योजना',
    caption: 'भुगतान योजना, हर कोटेशन की रकम के साथ',
    milestone: 'माइलस्टोन',
    share: 'हिस्सा',
    handover: 'हैंडओवर',
  },
  kn: {
    title: 'ಪಾವತಿ ಯೋಜನೆ',
    caption: 'ಪಾವತಿ ಯೋಜನೆ, ಪ್ರತಿ ಕೊಟೇಶನ್‌ನ ಮೊತ್ತಗಳೊಂದಿಗೆ',
    milestone: 'ಮೈಲ್‌ಸ್ಟೋನ್',
    share: 'ಪಾಲು',
    handover: 'ಹಸ್ತಾಂತರ',
  },
});
