// Why a coupon does not apply (lib/storefront/promotions.ts), by core-api's refusal code.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopCouponRefusals = defineCatalogue('libShopCouponRefusals', {
  en: {
    COUPON_UNKNOWN: 'We do not know this code. Check it, or remove it.',
    COUPON_ENDED: 'This offer has ended.',
    COUPON_USED: 'You have used this coupon already, or it is no longer available.',
    COUPON_MINIMUM: 'Your cart is below this coupon’s minimum. Add more to use it.',
    COUPON_NOT_YOURS: 'This coupon was given to another account, so it does not work on yours.',
    COUPON_NOT_FOR_THESE: 'This coupon does not cover anything in your cart.',
  },
  hi: {
    COUPON_UNKNOWN: 'हम यह कोड नहीं पहचानते। इसे जाँचें, या हटा दें।',
    COUPON_ENDED: 'यह ऑफ़र खत्म हो गया है।',
    COUPON_USED: 'आप यह कूपन पहले ही इस्तेमाल कर चुके हैं, या यह अब उपलब्ध नहीं है।',
    COUPON_MINIMUM:
      'आपका कार्ट इस कूपन की न्यूनतम राशि से कम है। इसे इस्तेमाल करने के लिए और जोड़ें।',
    COUPON_NOT_YOURS: 'यह कूपन किसी दूसरे खाते को दिया गया था, इसलिए आपके खाते पर काम नहीं करता।',
    COUPON_NOT_FOR_THESE: 'यह कूपन आपके कार्ट की किसी भी चीज़ पर लागू नहीं होता।',
  },
  kn: {
    COUPON_UNKNOWN: 'ಈ ಕೋಡ್ ನಮಗೆ ತಿಳಿದಿಲ್ಲ. ಅದನ್ನು ಪರಿಶೀಲಿಸಿ, ಅಥವಾ ತೆಗೆದುಹಾಕಿ.',
    COUPON_ENDED: 'ಈ ಆಫರ್ ಮುಗಿದಿದೆ.',
    COUPON_USED: 'ನೀವು ಈ ಕೂಪನ್ ಅನ್ನು ಈಗಾಗಲೇ ಬಳಸಿದ್ದೀರಿ, ಅಥವಾ ಅದು ಇನ್ನು ಲಭ್ಯವಿಲ್ಲ.',
    COUPON_MINIMUM:
      'ನಿಮ್ಮ ಕಾರ್ಟ್ ಈ ಕೂಪನ್‌ನ ಕನಿಷ್ಠ ಮೊತ್ತಕ್ಕಿಂತ ಕಡಿಮೆ ಇದೆ. ಅದನ್ನು ಬಳಸಲು ಇನ್ನಷ್ಟು ಸೇರಿಸಿ.',
    COUPON_NOT_YOURS:
      'ಈ ಕೂಪನ್ ಬೇರೊಂದು ಖಾತೆಗೆ ನೀಡಲಾಗಿದೆ, ಆದ್ದರಿಂದ ನಿಮ್ಮ ಖಾತೆಯಲ್ಲಿ ಕೆಲಸ ಮಾಡುವುದಿಲ್ಲ.',
    COUPON_NOT_FOR_THESE: 'ಈ ಕೂಪನ್ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನ ಯಾವುದಕ್ಕೂ ಅನ್ವಯಿಸುವುದಿಲ್ಲ.',
  },
});
