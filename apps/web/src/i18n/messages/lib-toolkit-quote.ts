// A vendor's quote's state in words for its client (lib/toolkit-quote.ts).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libToolkitQuote = defineCatalogue('libToolkitQuote', {
  en: {
    declined: 'You declined this quote.',
    acceptedPaid: 'Accepted and paid.',
    acceptedInvoice: 'Accepted. The tax invoice is below.',
    acceptedBy: 'Accepted by {name}.',
    acceptedByYou: 'Accepted by you.',
    waiting: 'Waiting for your answer.',
  },
  hi: {
    declined: 'आपने यह कोटेशन अस्वीकार कर दिया।',
    acceptedPaid: 'स्वीकार किया गया और भुगतान हो गया।',
    acceptedInvoice: 'स्वीकार किया गया। टैक्स इनवॉइस नीचे है।',
    acceptedBy: '{name} ने स्वीकार किया।',
    acceptedByYou: 'आपने स्वीकार किया।',
    waiting: 'आपके जवाब का इंतज़ार है।',
  },
  kn: {
    declined: 'ನೀವು ಈ ಕೊಟೇಶನ್ ನಿರಾಕರಿಸಿದ್ದೀರಿ.',
    acceptedPaid: 'ಒಪ್ಪಲಾಗಿದೆ ಮತ್ತು ಪಾವತಿಸಲಾಗಿದೆ.',
    acceptedInvoice: 'ಒಪ್ಪಲಾಗಿದೆ. ತೆರಿಗೆ ಇನ್‌ವಾಯ್ಸ್ ಕೆಳಗಿದೆ.',
    acceptedBy: '{name} ಒಪ್ಪಿದ್ದಾರೆ.',
    acceptedByYou: 'ನೀವು ಒಪ್ಪಿದ್ದೀರಿ.',
    waiting: 'ನಿಮ್ಮ ಉತ್ತರಕ್ಕಾಗಿ ಕಾಯಲಾಗುತ್ತಿದೆ.',
  },
});
