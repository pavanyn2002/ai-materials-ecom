// What a vendor's quote page says to its client after an answer (lib/toolkit-quote.ts), by code.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libQuoteNotices = defineCatalogue('libQuoteNotices', {
  en: {
    accepted: 'Thank you: you accepted the quote. The business has been told.',
    declined: 'You declined the quote. The business has been told.',
    paid: 'Thank you: your payment is being recorded.',
    pdf_pending: 'The PDF is being prepared; try again in a minute.',
  },
  hi: {
    accepted: 'धन्यवाद: आपने कोटेशन स्वीकार कर लिया। व्यवसाय को बता दिया गया है।',
    declined: 'आपने कोटेशन अस्वीकार कर दिया। व्यवसाय को बता दिया गया है।',
    paid: 'धन्यवाद: आपका भुगतान दर्ज किया जा रहा है।',
    pdf_pending: 'PDF तैयार हो रहा है; एक मिनट में फिर से कोशिश करें।',
  },
  kn: {
    accepted: 'ಧನ್ಯವಾದಗಳು: ನೀವು ಕೊಟೇಶನ್ ಒಪ್ಪಿದ್ದೀರಿ. ವ್ಯಾಪಾರಕ್ಕೆ ತಿಳಿಸಲಾಗಿದೆ.',
    declined: 'ನೀವು ಕೊಟೇಶನ್ ನಿರಾಕರಿಸಿದ್ದೀರಿ. ವ್ಯಾಪಾರಕ್ಕೆ ತಿಳಿಸಲಾಗಿದೆ.',
    paid: 'ಧನ್ಯವಾದಗಳು: ನಿಮ್ಮ ಪಾವತಿಯನ್ನು ದಾಖಲಿಸಲಾಗುತ್ತಿದೆ.',
    pdf_pending: 'PDF ಸಿದ್ಧವಾಗುತ್ತಿದೆ; ಒಂದು ನಿಮಿಷದಲ್ಲಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  },
});
