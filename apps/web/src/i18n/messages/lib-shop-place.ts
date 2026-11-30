// The delivery promise in words for the buy box (lib/storefront/place.ts).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopPlace = defineCatalogue('libShopPlace', {
  en: {
    promiseFree: 'Arrives at {pincode} by {date}. Delivery free, confirmed at checkout.',
    promisePaid:
      'Arrives at {pincode} by {date}. Delivery {amount} with GST, confirmed at checkout.',
    notServiceable: 'We cannot deliver this to {pincode} yet.',
    atCheckout: 'Delivery to {pincode}: the date and charge show at checkout.',
  },
  hi: {
    promiseFree: '{date} तक {pincode} पहुँचेगा। डिलीवरी मुफ़्त, चेकआउट पर पक्की होगी।',
    promisePaid: '{date} तक {pincode} पहुँचेगा। डिलीवरी GST सहित {amount}, चेकआउट पर पक्की होगी।',
    notServiceable: 'हम अभी इसे {pincode} पर नहीं पहुँचा सकते।',
    atCheckout: '{pincode} पर डिलीवरी: तारीख और शुल्क चेकआउट पर दिखेंगे।',
  },
  kn: {
    promiseFree:
      '{date} ರೊಳಗೆ {pincode} ಗೆ ತಲುಪುತ್ತದೆ. ಡೆಲಿವರಿ ಉಚಿತ, ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ಖಚಿತವಾಗುತ್ತದೆ.',
    promisePaid:
      '{date} ರೊಳಗೆ {pincode} ಗೆ ತಲುಪುತ್ತದೆ. ಡೆಲಿವರಿ GST ಸೇರಿ {amount}, ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ಖಚಿತವಾಗುತ್ತದೆ.',
    notServiceable: 'ನಾವು ಇದನ್ನು ಇನ್ನೂ {pincode} ಗೆ ತಲುಪಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    atCheckout: '{pincode} ಗೆ ಡೆಲಿವರಿ: ದಿನಾಂಕ ಮತ್ತು ಶುಲ್ಕ ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ಕಾಣಿಸುತ್ತವೆ.',
  },
});
