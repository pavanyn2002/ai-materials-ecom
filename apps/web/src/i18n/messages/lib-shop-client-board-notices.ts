// What the designer's board page says after a client-board action (lib/storefront/client-boards.ts).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopClientBoardNotices = defineCatalogue('libShopClientBoardNotices', {
  en: {
    created_some:
      'Board made from the template, without the things on it that are no longer on sale.',
    TEMPLATE_UNKNOWN:
      'That template is no longer offered. Choose another, or start an empty board.',
    item_saved: 'Quantity and spec saved.',
    quantity: 'Give a quantity from 1 to 1,00,000, or leave it empty.',
    spec: 'Keep the spec to {max} characters or fewer.',
    priced: 'Prices for your client saved.',
    margin: 'Give a margin from 0 to 100%, with up to two decimals.',
    duplicated: 'This is a copy, without the link or your client’s answers.',
    revoked: 'The link is stopped; your client can no longer open it.',
    ITEM_EXISTS: 'That size or finish is already on the board.',
    NO_LIVE_LINK:
      'Your client’s answers count while their link works. Share the board again, and let them answer.',
    convert_none:
      'None of the approved things could go in your cart: each needs a size or finish, a quantity, and a seller for the link’s place.',
  },
  hi: {
    created_some: 'टेम्पलेट से बोर्ड बना, उन चीज़ों के बिना जो अब बिक्री पर नहीं हैं।',
    TEMPLATE_UNKNOWN: 'वह टेम्पलेट अब उपलब्ध नहीं है। कोई दूसरा चुनें, या खाली बोर्ड शुरू करें।',
    item_saved: 'मात्रा और स्पेसिफ़िकेशन सहेजे गए।',
    quantity: '1 से 1,00,000 तक की मात्रा दें, या खाली छोड़ दें।',
    spec: 'स्पेसिफ़िकेशन {max} अक्षरों या उससे कम में रखें।',
    priced: 'आपके क्लाइंट के लिए कीमतें सहेजी गईं।',
    margin: '0 से 100% तक का मार्जिन दें, ज़्यादा से ज़्यादा दो दशमलव तक।',
    duplicated: 'यह एक कॉपी है, लिंक या आपके क्लाइंट के जवाबों के बिना।',
    revoked: 'लिंक रोक दिया गया है; आपका क्लाइंट अब इसे नहीं खोल सकता।',
    ITEM_EXISTS: 'वह साइज़ या फ़िनिश पहले से बोर्ड पर है।',
    NO_LIVE_LINK:
      'आपके क्लाइंट के जवाब तभी गिने जाते हैं जब उनका लिंक चालू हो। बोर्ड फिर से साझा करें, और उन्हें जवाब देने दें।',
    convert_none:
      'मंज़ूर की गई कोई भी चीज़ आपके कार्ट में नहीं जा सकी: हर एक को साइज़ या फ़िनिश, मात्रा, और लिंक की जगह के लिए विक्रेता चाहिए।',
  },
  kn: {
    created_some: 'ಟೆಂಪ್ಲೇಟ್‌ನಿಂದ ಬೋರ್ಡ್ ರಚಿಸಲಾಗಿದೆ, ಇನ್ನು ಮಾರಾಟಕ್ಕಿಲ್ಲದ ವಸ್ತುಗಳಿಲ್ಲದೆ.',
    TEMPLATE_UNKNOWN: 'ಆ ಟೆಂಪ್ಲೇಟ್ ಇನ್ನು ಲಭ್ಯವಿಲ್ಲ. ಬೇರೊಂದನ್ನು ಆರಿಸಿ, ಅಥವಾ ಖಾಲಿ ಬೋರ್ಡ್ ಆರಂಭಿಸಿ.',
    item_saved: 'ಪ್ರಮಾಣ ಮತ್ತು ವಿವರಣೆ ಉಳಿಸಲಾಗಿದೆ.',
    quantity: '1 ರಿಂದ 1,00,000 ವರೆಗಿನ ಪ್ರಮಾಣ ನೀಡಿ, ಅಥವಾ ಖಾಲಿ ಬಿಡಿ.',
    spec: 'ವಿವರಣೆಯನ್ನು {max} ಅಕ್ಷರಗಳು ಅಥವಾ ಕಡಿಮೆಯಲ್ಲಿ ಇಡಿ.',
    priced: 'ನಿಮ್ಮ ಕ್ಲೈಂಟ್‌ಗಾಗಿ ಬೆಲೆಗಳನ್ನು ಉಳಿಸಲಾಗಿದೆ.',
    margin: '0 ರಿಂದ 100% ವರೆಗಿನ ಮಾರ್ಜಿನ್ ನೀಡಿ, ಗರಿಷ್ಠ ಎರಡು ದಶಮಾಂಶಗಳೊಂದಿಗೆ.',
    duplicated: 'ಇದು ಪ್ರತಿ, ಲಿಂಕ್ ಅಥವಾ ನಿಮ್ಮ ಕ್ಲೈಂಟ್‌ನ ಉತ್ತರಗಳಿಲ್ಲದೆ.',
    revoked: 'ಲಿಂಕ್ ನಿಲ್ಲಿಸಲಾಗಿದೆ; ನಿಮ್ಮ ಕ್ಲೈಂಟ್ ಇನ್ನು ಅದನ್ನು ತೆರೆಯಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    ITEM_EXISTS: 'ಆ ಗಾತ್ರ ಅಥವಾ ಫಿನಿಶ್ ಈಗಾಗಲೇ ಬೋರ್ಡ್‌ನಲ್ಲಿದೆ.',
    NO_LIVE_LINK:
      'ನಿಮ್ಮ ಕ್ಲೈಂಟ್‌ನ ಲಿಂಕ್ ಕೆಲಸ ಮಾಡುತ್ತಿರುವಾಗ ಮಾತ್ರ ಅವರ ಉತ್ತರಗಳು ಎಣಿಕೆಯಾಗುತ್ತವೆ. ಬೋರ್ಡ್ ಅನ್ನು ಮತ್ತೆ ಹಂಚಿಕೊಳ್ಳಿ, ಮತ್ತು ಅವರಿಗೆ ಉತ್ತರಿಸಲು ಬಿಡಿ.',
    convert_none:
      'ಒಪ್ಪಿದ ಯಾವುದೇ ವಸ್ತು ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ ಹೋಗಲಿಲ್ಲ: ಪ್ರತಿಯೊಂದಕ್ಕೂ ಗಾತ್ರ ಅಥವಾ ಫಿನಿಶ್, ಪ್ರಮಾಣ, ಮತ್ತು ಲಿಂಕ್‌ನ ಸ್ಥಳಕ್ಕೆ ಮಾರಾಟಗಾರರು ಬೇಕು.',
  },
});
