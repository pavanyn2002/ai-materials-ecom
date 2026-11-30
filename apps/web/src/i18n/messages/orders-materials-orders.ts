// A materials order's page and the page reviewing its seller (app/account/materials-orders).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const ordersMaterialsOrders = defineCatalogue('ordersMaterialsOrders', {
  en: {
    metaTitle: 'Your materials order',
    materials: 'Materials',
    orderFrom: 'Order from {seller}',
    meta: '{n, plural, one {# item} other {# items}} · {city}',
    getHelp: 'Get help with this',
    orderDetails: 'Order details',
    yourReview: 'Your review',
    reviewSeller: 'Review the seller',
    reviewMetaTitle: 'Review the seller',
    reviewTitle: 'Review {seller}',
  },
  hi: {
    metaTitle: 'आपका सामान का ऑर्डर',
    materials: 'सामान',
    orderFrom: '{seller} से ऑर्डर',
    meta: '{n, plural, one {# सामान} other {# सामान}} · {city}',
    getHelp: 'इसमें मदद पाएँ',
    orderDetails: 'ऑर्डर का विवरण',
    yourReview: 'आपकी समीक्षा',
    reviewSeller: 'विक्रेता की समीक्षा करें',
    reviewMetaTitle: 'विक्रेता की समीक्षा करें',
    reviewTitle: '{seller} की समीक्षा करें',
  },
  kn: {
    metaTitle: 'ನಿಮ್ಮ ಸಾಮಗ್ರಿಗಳ ಆರ್ಡರ್',
    materials: 'ಸಾಮಗ್ರಿಗಳು',
    orderFrom: '{seller} ಅವರಿಂದ ಆರ್ಡರ್',
    meta: '{n, plural, one {# ವಸ್ತು} other {# ವಸ್ತುಗಳು}} · {city}',
    getHelp: 'ಇದಕ್ಕೆ ಸಹಾಯ ಪಡೆಯಿರಿ',
    orderDetails: 'ಆರ್ಡರ್ ವಿವರಗಳು',
    yourReview: 'ನಿಮ್ಮ ವಿಮರ್ಶೆ',
    reviewSeller: 'ಮಾರಾಟಗಾರರನ್ನು ವಿಮರ್ಶಿಸಿ',
    reviewMetaTitle: 'ಮಾರಾಟಗಾರರನ್ನು ವಿಮರ್ಶಿಸಿ',
    reviewTitle: '{seller} ಅವರನ್ನು ವಿಮರ್ಶಿಸಿ',
  },
});
