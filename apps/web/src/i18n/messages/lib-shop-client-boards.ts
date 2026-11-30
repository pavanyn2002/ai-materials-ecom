// Client boards in words (lib/storefront/client-boards.ts): what the client sees of the prices, the
// link's state, and why the cart's buyer stayed as it was.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopClientBoards = defineCatalogue('libShopClientBoards', {
  en: {
    showPrices_none: 'No prices',
    showPrices_client: 'Client price (with your margin)',
    showPrices_trade: 'Your trade price',
    clientPrice: 'Your price: {price} each, before GST',
    tradePrice: 'Trade price: {price} each, before GST',
    seenClient: '{price}, your client price',
    seenTrade: '{price}, your trade price',
    linkShared: 'Shared with {contact}',
    linkStopped: 'The link to {contact} was stopped',
    linkExpired: 'The link to {contact} has expired',
    buyer_not_a_member:
      'You are no longer a member of the business chosen in your cart, so it is at list prices. Choose again in your cart.',
    buyer_not_verified:
      'The business chosen in your cart is not verified now, so it is at list prices. Buy for yourself, or write to us.',
  },
  hi: {
    showPrices_none: 'कोई कीमत नहीं',
    showPrices_client: 'क्लाइंट कीमत (आपके मार्जिन के साथ)',
    showPrices_trade: 'आपकी ट्रेड कीमत',
    clientPrice: 'आपकी कीमत: {price} प्रति नग, GST से पहले',
    tradePrice: 'ट्रेड कीमत: {price} प्रति नग, GST से पहले',
    seenClient: '{price}, आपकी क्लाइंट कीमत',
    seenTrade: '{price}, आपकी ट्रेड कीमत',
    linkShared: '{contact} के साथ साझा किया गया',
    linkStopped: '{contact} को भेजा गया लिंक रोक दिया गया',
    linkExpired: '{contact} को भेजे गए लिंक की अवधि खत्म हो गई',
    buyer_not_a_member:
      'आप अब अपने कार्ट में चुने गए व्यवसाय के सदस्य नहीं हैं, इसलिए यह सूची कीमतों पर है। अपने कार्ट में फिर से चुनें।',
    buyer_not_verified:
      'आपके कार्ट में चुना गया व्यवसाय अभी सत्यापित नहीं है, इसलिए यह सूची कीमतों पर है। अपने लिए खरीदें, या हमें लिखें।',
  },
  kn: {
    showPrices_none: 'ಬೆಲೆಗಳಿಲ್ಲ',
    showPrices_client: 'ಕ್ಲೈಂಟ್ ಬೆಲೆ (ನಿಮ್ಮ ಮಾರ್ಜಿನ್‌ನೊಂದಿಗೆ)',
    showPrices_trade: 'ನಿಮ್ಮ ಟ್ರೇಡ್ ಬೆಲೆ',
    clientPrice: 'ನಿಮ್ಮ ಬೆಲೆ: ಪ್ರತಿಯೊಂದಕ್ಕೆ {price}, GST ಮೊದಲು',
    tradePrice: 'ಟ್ರೇಡ್ ಬೆಲೆ: ಪ್ರತಿಯೊಂದಕ್ಕೆ {price}, GST ಮೊದಲು',
    seenClient: '{price}, ನಿಮ್ಮ ಕ್ಲೈಂಟ್ ಬೆಲೆ',
    seenTrade: '{price}, ನಿಮ್ಮ ಟ್ರೇಡ್ ಬೆಲೆ',
    linkShared: '{contact} ಅವರೊಂದಿಗೆ ಹಂಚಿಕೊಳ್ಳಲಾಗಿದೆ',
    linkStopped: '{contact} ಅವರಿಗೆ ಕಳುಹಿಸಿದ ಲಿಂಕ್ ನಿಲ್ಲಿಸಲಾಗಿದೆ',
    linkExpired: '{contact} ಅವರಿಗೆ ಕಳುಹಿಸಿದ ಲಿಂಕ್‌ನ ಅವಧಿ ಮುಗಿದಿದೆ',
    buyer_not_a_member:
      'ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿ ಆರಿಸಿದ ವ್ಯಾಪಾರದ ಸದಸ್ಯರು ನೀವು ಇನ್ನು ಅಲ್ಲ, ಆದ್ದರಿಂದ ಇದು ಪಟ್ಟಿ ಬೆಲೆಗಳಲ್ಲಿದೆ. ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿ ಮತ್ತೆ ಆರಿಸಿ.',
    buyer_not_verified:
      'ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿ ಆರಿಸಿದ ವ್ಯಾಪಾರವು ಈಗ ಪರಿಶೀಲಿಸಲ್ಪಟ್ಟಿಲ್ಲ, ಆದ್ದರಿಂದ ಇದು ಪಟ್ಟಿ ಬೆಲೆಗಳಲ್ಲಿದೆ. ನಿಮಗಾಗಿ ಖರೀದಿಸಿ, ಅಥವಾ ನಮಗೆ ಬರೆಯಿರಿ.',
  },
});
