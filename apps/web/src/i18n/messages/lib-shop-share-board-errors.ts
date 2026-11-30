// Why sharing a client board did not make a link (lib/storefront/client-boards.ts), by code.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopShareBoardErrors = defineCatalogue('libShopShareBoardErrors', {
  en: {
    contact: 'Give your client’s mobile number or email address.',
    CONTACT_INVALID:
      'That is not a mobile number or email address we can use. Check it and try again.',
    sign_in: 'Sign in again to share the board.',
    NOT_FOUND: 'This board is no longer yours to share.',
    RATE_LIMITED: 'Too many tries at once; wait a minute and try again.',
    failed: 'We could not make the link; try again.',
  },
  hi: {
    contact: 'अपने क्लाइंट का मोबाइल नंबर या ईमेल पता दें।',
    CONTACT_INVALID:
      'यह ऐसा मोबाइल नंबर या ईमेल पता नहीं है जिसका हम इस्तेमाल कर सकें। जाँचें और फिर से कोशिश करें।',
    sign_in: 'बोर्ड साझा करने के लिए फिर से साइन इन करें।',
    NOT_FOUND: 'यह बोर्ड अब आपका नहीं है, इसलिए आप इसे साझा नहीं कर सकते।',
    RATE_LIMITED: 'एक साथ बहुत सारी कोशिशें हुईं; एक मिनट रुकें और फिर से कोशिश करें।',
    failed: 'हम लिंक नहीं बना सके; फिर से कोशिश करें।',
  },
  kn: {
    contact: 'ನಿಮ್ಮ ಕ್ಲೈಂಟ್‌ನ ಮೊಬೈಲ್ ಸಂಖ್ಯೆ ಅಥವಾ ಇಮೇಲ್ ವಿಳಾಸ ನೀಡಿ.',
    CONTACT_INVALID:
      'ಅದು ನಾವು ಬಳಸಬಹುದಾದ ಮೊಬೈಲ್ ಸಂಖ್ಯೆ ಅಥವಾ ಇಮೇಲ್ ವಿಳಾಸವಲ್ಲ. ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    sign_in: 'ಬೋರ್ಡ್ ಹಂಚಿಕೊಳ್ಳಲು ಮತ್ತೆ ಸೈನ್ ಇನ್ ಮಾಡಿ.',
    NOT_FOUND: 'ಈ ಬೋರ್ಡ್ ಇನ್ನು ನಿಮ್ಮದಲ್ಲ, ಆದ್ದರಿಂದ ಹಂಚಿಕೊಳ್ಳಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    RATE_LIMITED: 'ಒಮ್ಮೆಗೆ ಹಲವು ಪ್ರಯತ್ನಗಳು; ಒಂದು ನಿಮಿಷ ಕಾದು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    failed: 'ಲಿಂಕ್ ರಚಿಸಲು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  },
});
