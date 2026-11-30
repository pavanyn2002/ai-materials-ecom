// Why sharing a cart did not make a link (lib/storefront/shared-carts.ts), by code.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopShareErrors = defineCatalogue('libShopShareErrors', {
  en: {
    note: 'Keep the note to {max} characters or fewer.',
    sign_in: 'Sign in again to share your cart.',
    CART_EMPTY: 'Your cart is empty. Add what the job needs, then share it.',
    TOO_MANY_SHARES: 'You have 50 links working now. Revoke one under Shared carts first.',
    RATE_LIMITED: 'Too many tries at once; wait a minute and try again.',
    failed: 'We could not make the link; try again.',
  },
  hi: {
    note: 'नोट {max} अक्षरों या उससे कम में रखें।',
    sign_in: 'अपना कार्ट साझा करने के लिए फिर से साइन इन करें।',
    CART_EMPTY: 'आपका कार्ट खाली है। काम के लिए जो चाहिए वह जोड़ें, फिर साझा करें।',
    TOO_MANY_SHARES: 'अभी आपके 50 लिंक चालू हैं। पहले साझा किए गए कार्ट में से एक रद्द करें।',
    RATE_LIMITED: 'एक साथ बहुत सारी कोशिशें हुईं; एक मिनट रुकें और फिर से कोशिश करें।',
    failed: 'हम लिंक नहीं बना सके; फिर से कोशिश करें।',
  },
  kn: {
    note: 'ಟಿಪ್ಪಣಿಯನ್ನು {max} ಅಕ್ಷರಗಳು ಅಥವಾ ಕಡಿಮೆಯಲ್ಲಿ ಇಡಿ.',
    sign_in: 'ನಿಮ್ಮ ಕಾರ್ಟ್ ಹಂಚಿಕೊಳ್ಳಲು ಮತ್ತೆ ಸೈನ್ ಇನ್ ಮಾಡಿ.',
    CART_EMPTY: 'ನಿಮ್ಮ ಕಾರ್ಟ್ ಖಾಲಿಯಾಗಿದೆ. ಕೆಲಸಕ್ಕೆ ಬೇಕಾದುದನ್ನು ಸೇರಿಸಿ, ನಂತರ ಹಂಚಿಕೊಳ್ಳಿ.',
    TOO_MANY_SHARES:
      'ಈಗ ನಿಮ್ಮ 50 ಲಿಂಕ್‌ಗಳು ಚಾಲ್ತಿಯಲ್ಲಿವೆ. ಮೊದಲು ಹಂಚಿಕೊಂಡ ಕಾರ್ಟ್‌ಗಳಲ್ಲಿ ಒಂದನ್ನು ರದ್ದುಗೊಳಿಸಿ.',
    RATE_LIMITED: 'ಒಮ್ಮೆಗೆ ಹಲವು ಪ್ರಯತ್ನಗಳು; ಒಂದು ನಿಮಿಷ ಕಾದು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    failed: 'ಲಿಂಕ್ ರಚಿಸಲು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  },
});
