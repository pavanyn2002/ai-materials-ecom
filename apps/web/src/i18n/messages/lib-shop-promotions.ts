// Why a coupon on the cart is waiting (lib/storefront/promotions.ts).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopPromotions = defineCatalogue('libShopPromotions', {
  en: {
    waitingBlocked: 'It applies once every item in your cart can be bought.',
    waitingNothing: 'It takes nothing off your cart as it is now.',
  },
  hi: {
    waitingBlocked: 'यह तब लागू होगा जब आपके कार्ट की हर चीज़ खरीदी जा सके।',
    waitingNothing: 'आपके कार्ट में अभी जो है, उस पर यह कुछ भी कम नहीं करता।',
  },
  kn: {
    waitingBlocked: 'ನಿಮ್ಮ ಕಾರ್ಟ್‌ನ ಪ್ರತಿಯೊಂದು ವಸ್ತುವನ್ನು ಖರೀದಿಸಲು ಸಾಧ್ಯವಾದಾಗ ಇದು ಅನ್ವಯಿಸುತ್ತದೆ.',
    waitingNothing: 'ನಿಮ್ಮ ಕಾರ್ಟ್ ಈಗಿರುವಂತೆ ಇದು ಏನನ್ನೂ ಕಡಿಮೆ ಮಾಡುವುದಿಲ್ಲ.',
  },
});
