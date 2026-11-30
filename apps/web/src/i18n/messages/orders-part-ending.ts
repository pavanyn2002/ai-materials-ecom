// Why one seller's part of a paid order ended without the goods, and giving up an order that
// waits for payment (docs/design/marketplace-orders.md §11, plan TD-07;
// components/account/shop-order-ending.tsx, lib/account/order-recovery.ts).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const ordersPartEnding = defineCatalogue('ordersPartEnding', {
  en: {
    stockUnavailable:
      'By the time your payment was confirmed, {seller} no longer had this in stock. We cancelled this part and are refunding it in full to the way you paid.',
    sellerRejected:
      '{seller} could not supply this part and cancelled it. We are refunding it in full to the way you paid.',
    notAccepted:
      '{seller} did not accept this part in time, so we cancelled it. We are refunding it in full to the way you paid.',
    restStands: 'The rest of your order is not affected.',
    cancelCheckout: 'Cancel this order',
    cancelCheckoutHint:
      'Nothing has been taken. Cancelling frees the items for others; they stay in your cart.',
  },
  hi: {
    stockUnavailable:
      'जब तक आपके भुगतान की पुष्टि हुई, {seller} के पास यह स्टॉक में नहीं रहा। हमने यह हिस्सा रद्द कर दिया है और इसका पूरा रिफ़ंड उसी तरीके से कर रहे हैं जिससे आपने भुगतान किया था।',
    sellerRejected:
      '{seller} यह हिस्सा नहीं दे सके और उन्होंने इसे रद्द कर दिया। हम इसका पूरा रिफ़ंड उसी तरीके से कर रहे हैं जिससे आपने भुगतान किया था।',
    notAccepted:
      '{seller} ने यह हिस्सा समय पर स्वीकार नहीं किया, इसलिए हमने इसे रद्द कर दिया। हम इसका पूरा रिफ़ंड उसी तरीके से कर रहे हैं जिससे आपने भुगतान किया था।',
    restStands: 'आपके ऑर्डर के बाकी हिस्से पर कोई असर नहीं पड़ा है।',
    cancelCheckout: 'यह ऑर्डर रद्द करें',
    cancelCheckoutHint:
      'कुछ नहीं लिया गया है। रद्द करने पर सामान दूसरों के लिए उपलब्ध हो जाता है; वह आपके कार्ट में बना रहता है।',
  },
  kn: {
    stockUnavailable:
      'ನಿಮ್ಮ ಪಾವತಿ ದೃಢಪಡುವ ಹೊತ್ತಿಗೆ, {seller} ಅವರ ಬಳಿ ಇದು ಸ್ಟಾಕ್‌ನಲ್ಲಿ ಇರಲಿಲ್ಲ. ನಾವು ಈ ಭಾಗವನ್ನು ರದ್ದುಗೊಳಿಸಿದ್ದೇವೆ ಮತ್ತು ನೀವು ಪಾವತಿಸಿದ ವಿಧಾನಕ್ಕೇ ಪೂರ್ಣ ಮರುಪಾವತಿ ಮಾಡುತ್ತಿದ್ದೇವೆ.',
    sellerRejected:
      '{seller} ಅವರಿಗೆ ಈ ಭಾಗವನ್ನು ಪೂರೈಸಲು ಆಗಲಿಲ್ಲ ಮತ್ತು ಅವರು ಅದನ್ನು ರದ್ದುಗೊಳಿಸಿದರು. ನೀವು ಪಾವತಿಸಿದ ವಿಧಾನಕ್ಕೇ ನಾವು ಪೂರ್ಣ ಮರುಪಾವತಿ ಮಾಡುತ್ತಿದ್ದೇವೆ.',
    notAccepted:
      '{seller} ಅವರು ಈ ಭಾಗವನ್ನು ಸಮಯಕ್ಕೆ ಒಪ್ಪಿಕೊಳ್ಳಲಿಲ್ಲ, ಆದ್ದರಿಂದ ನಾವು ಅದನ್ನು ರದ್ದುಗೊಳಿಸಿದ್ದೇವೆ. ನೀವು ಪಾವತಿಸಿದ ವಿಧಾನಕ್ಕೇ ನಾವು ಪೂರ್ಣ ಮರುಪಾವತಿ ಮಾಡುತ್ತಿದ್ದೇವೆ.',
    restStands: 'ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಉಳಿದ ಭಾಗಕ್ಕೆ ಯಾವುದೇ ತೊಂದರೆಯಾಗಿಲ್ಲ.',
    cancelCheckout: 'ಈ ಆರ್ಡರ್ ರದ್ದುಗೊಳಿಸಿ',
    cancelCheckoutHint:
      'ಏನನ್ನೂ ತೆಗೆದುಕೊಂಡಿಲ್ಲ. ರದ್ದುಗೊಳಿಸಿದರೆ ವಸ್ತುಗಳು ಇತರರಿಗೆ ಲಭ್ಯವಾಗುತ್ತವೆ; ಅವು ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲೇ ಇರುತ್ತವೆ.',
  },
});
