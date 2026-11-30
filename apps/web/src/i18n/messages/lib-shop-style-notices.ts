// What the style quiz pages say after an action (lib/storefront/style.ts), by code.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopStyleNotices = defineCatalogue('libShopStyleNotices', {
  en: {
    saved: 'Your style is saved. Collections now show what suits it first.',
    saved_guest:
      'Your style is saved on this device. Sign in and it moves to your account, once, by itself.',
    quiz: 'Answer at least 12 photos, then finish.',
    QUIZ_INVALID:
      'These answers could not be used; some photos may have changed. Take the quiz again, please.',
    QUIZ_UNAVAILABLE: 'The style quiz is not open just now.',
    failed: 'We could not save your answers just now. They are still here; try again in a moment.',
  },
  hi: {
    saved: 'आपकी स्टाइल सहेज ली गई। अब कलेक्शन में पहले वही दिखता है जो इसके अनुकूल है।',
    saved_guest:
      'आपकी स्टाइल इस डिवाइस पर सहेजी गई। साइन इन करें और यह एक बार, अपने आप आपके खाते में चली जाएगी।',
    quiz: 'कम से कम 12 फ़ोटो का जवाब दें, फिर पूरा करें।',
    QUIZ_INVALID:
      'ये जवाब इस्तेमाल नहीं हो सके; हो सकता है कुछ फ़ोटो बदल गई हों। कृपया क्विज़ फिर से दें।',
    QUIZ_UNAVAILABLE: 'स्टाइल क्विज़ अभी खुली नहीं है।',
    failed: 'हम अभी आपके जवाब सहेज नहीं सके। वे अभी भी यहीं हैं; थोड़ी देर में फिर से कोशिश करें।',
  },
  kn: {
    saved: 'ನಿಮ್ಮ ಶೈಲಿಯನ್ನು ಉಳಿಸಲಾಗಿದೆ. ಸಂಗ್ರಹಗಳು ಈಗ ಅದಕ್ಕೆ ಹೊಂದುವುದನ್ನು ಮೊದಲು ತೋರಿಸುತ್ತವೆ.',
    saved_guest:
      'ನಿಮ್ಮ ಶೈಲಿಯನ್ನು ಈ ಸಾಧನದಲ್ಲಿ ಉಳಿಸಲಾಗಿದೆ. ಸೈನ್ ಇನ್ ಮಾಡಿ, ಅದು ಒಮ್ಮೆ, ತಾನಾಗಿಯೇ ನಿಮ್ಮ ಖಾತೆಗೆ ಸರಿಯುತ್ತದೆ.',
    quiz: 'ಕನಿಷ್ಠ 12 ಫೋಟೋಗಳಿಗೆ ಉತ್ತರಿಸಿ, ನಂತರ ಮುಗಿಸಿ.',
    QUIZ_INVALID:
      'ಈ ಉತ್ತರಗಳನ್ನು ಬಳಸಲು ಆಗಲಿಲ್ಲ; ಕೆಲವು ಫೋಟೋಗಳು ಬದಲಾಗಿರಬಹುದು. ದಯವಿಟ್ಟು ಕ್ವಿಜ್ ಅನ್ನು ಮತ್ತೆ ತೆಗೆದುಕೊಳ್ಳಿ.',
    QUIZ_UNAVAILABLE: 'ಶೈಲಿ ಕ್ವಿಜ್ ಈಗ ತೆರೆದಿಲ್ಲ.',
    failed:
      'ನಿಮ್ಮ ಉತ್ತರಗಳನ್ನು ಈಗ ಉಳಿಸಲು ಆಗಲಿಲ್ಲ. ಅವು ಇನ್ನೂ ಇಲ್ಲೇ ಇವೆ; ಸ್ವಲ್ಪ ಸಮಯದಲ್ಲಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  },
});
