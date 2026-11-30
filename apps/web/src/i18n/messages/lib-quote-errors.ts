// Why a vendor's quote page could not take its client's answer (lib/toolkit-quote.ts), by code.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libQuoteErrors = defineCatalogue('libQuoteErrors', {
  en: {
    name: 'Type your name to accept.',
    consent: 'Tick the box to accept the quote.',
    gone: 'This quote can no longer be answered.',
    failed: 'That did not work; try again.',
  },
  hi: {
    name: 'स्वीकार करने के लिए अपना नाम लिखें।',
    consent: 'कोटेशन स्वीकार करने के लिए बॉक्स पर टिक करें।',
    gone: 'इस कोटेशन का अब जवाब नहीं दिया जा सकता।',
    failed: 'यह नहीं हो सका; फिर से कोशिश करें।',
  },
  kn: {
    name: 'ಒಪ್ಪಲು ನಿಮ್ಮ ಹೆಸರನ್ನು ಟೈಪ್ ಮಾಡಿ.',
    consent: 'ಕೊಟೇಶನ್ ಒಪ್ಪಲು ಬಾಕ್ಸ್ ಟಿಕ್ ಮಾಡಿ.',
    gone: 'ಈ ಕೊಟೇಶನ್‌ಗೆ ಇನ್ನು ಉತ್ತರಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    failed: 'ಅದು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  },
});
