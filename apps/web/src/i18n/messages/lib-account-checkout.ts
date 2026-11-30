// The shop checkout's price check in words (lib/account/checkout.ts).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountCheckout = defineCatalogue('libAccountCheckout', {
  en: {
    priceChanged:
      'The price changed while you were checking out: an offer ended or ran out. Nothing was taken. Check the amount below and place the order again.',
    priceChangedNow:
      'The price changed while you were checking out: an offer ended or ran out. Nothing was taken. You now pay {amount}. Check the amount below and place the order again.',
  },
  hi: {
    priceChanged:
      'आपके चेकआउट करते समय कीमत बदल गई: कोई ऑफ़र खत्म हो गया या उसकी सीमा पूरी हो गई। कुछ नहीं लिया गया। नीचे राशि जाँचें और फिर से ऑर्डर करें।',
    priceChangedNow:
      'आपके चेकआउट करते समय कीमत बदल गई: कोई ऑफ़र खत्म हो गया या उसकी सीमा पूरी हो गई। कुछ नहीं लिया गया। अब आपको {amount} चुकाने हैं। नीचे राशि जाँचें और फिर से ऑर्डर करें।',
  },
  kn: {
    priceChanged:
      'ನೀವು ಚೆಕ್‌ಔಟ್ ಮಾಡುತ್ತಿರುವಾಗ ಬೆಲೆ ಬದಲಾಗಿದೆ: ಒಂದು ಆಫರ್ ಮುಗಿದಿದೆ ಅಥವಾ ಖಾಲಿಯಾಗಿದೆ. ಏನನ್ನೂ ತೆಗೆದುಕೊಂಡಿಲ್ಲ. ಕೆಳಗಿನ ಮೊತ್ತವನ್ನು ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಆರ್ಡರ್ ಮಾಡಿ.',
    priceChangedNow:
      'ನೀವು ಚೆಕ್‌ಔಟ್ ಮಾಡುತ್ತಿರುವಾಗ ಬೆಲೆ ಬದಲಾಗಿದೆ: ಒಂದು ಆಫರ್ ಮುಗಿದಿದೆ ಅಥವಾ ಖಾಲಿಯಾಗಿದೆ. ಏನನ್ನೂ ತೆಗೆದುಕೊಂಡಿಲ್ಲ. ಈಗ ನೀವು {amount} ಪಾವತಿಸಬೇಕು. ಕೆಳಗಿನ ಮೊತ್ತವನ್ನು ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಆರ್ಡರ್ ಮಾಡಿ.',
  },
});
