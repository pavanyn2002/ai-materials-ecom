// Showing a project in the public gallery: the customer's consent on the project page.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountGallery = defineCatalogue('accountGallery', {
  en: {
    title: 'Show this project',
    agreed:
      'You agreed on {date} that we may show photos of this project in our gallery: the area and the work, never your name or address.',
    stop: 'Stop showing it',
    ask: 'May we show photos of the work in our gallery? Only the area and the work, never your name or address. You can stop it at any time; it comes off the site within a minute.',
    yes: 'Yes, you may show it',
    howUsed: 'How we use photos: our <link>privacy notice</link>.',
  },
  hi: {
    title: 'यह प्रोजेक्ट दिखाएँ',
    agreed:
      'आपने {date} को सहमति दी थी कि हम इस प्रोजेक्ट की फ़ोटो अपनी गैलरी में दिखा सकते हैं: इलाका और काम, आपका नाम या पता कभी नहीं।',
    stop: 'दिखाना बंद करें',
    ask: 'क्या हम काम की फ़ोटो अपनी गैलरी में दिखा सकते हैं? सिर्फ़ इलाका और काम, आपका नाम या पता कभी नहीं। आप इसे कभी भी रोक सकते हैं; यह एक मिनट के अंदर साइट से हट जाता है।',
    yes: 'हाँ, आप दिखा सकते हैं',
    howUsed: 'हम फ़ोटो का इस्तेमाल कैसे करते हैं: हमारी <link>निजता सूचना</link>।',
  },
  kn: {
    title: 'ಈ ಪ್ರಾಜೆಕ್ಟ್ ತೋರಿಸಿ',
    agreed:
      'ಈ ಪ್ರಾಜೆಕ್ಟ್‌ನ ಫೋಟೋಗಳನ್ನು ನಮ್ಮ ಗ್ಯಾಲರಿಯಲ್ಲಿ ತೋರಿಸಬಹುದು ಎಂದು ನೀವು {date} ರಂದು ಒಪ್ಪಿದ್ದೀರಿ: ಪ್ರದೇಶ ಮತ್ತು ಕೆಲಸ, ನಿಮ್ಮ ಹೆಸರು ಅಥವಾ ವಿಳಾಸ ಎಂದಿಗೂ ಅಲ್ಲ.',
    stop: 'ತೋರಿಸುವುದನ್ನು ನಿಲ್ಲಿಸಿ',
    ask: 'ಕೆಲಸದ ಫೋಟೋಗಳನ್ನು ನಮ್ಮ ಗ್ಯಾಲರಿಯಲ್ಲಿ ತೋರಿಸಬಹುದೇ? ಪ್ರದೇಶ ಮತ್ತು ಕೆಲಸ ಮಾತ್ರ, ನಿಮ್ಮ ಹೆಸರು ಅಥವಾ ವಿಳಾಸ ಎಂದಿಗೂ ಅಲ್ಲ. ನೀವು ಯಾವಾಗ ಬೇಕಾದರೂ ಇದನ್ನು ನಿಲ್ಲಿಸಬಹುದು; ಒಂದು ನಿಮಿಷದೊಳಗೆ ಅದು ಸೈಟ್‌ನಿಂದ ತೆಗೆಯಲ್ಪಡುತ್ತದೆ.',
    yes: 'ಹೌದು, ನೀವು ತೋರಿಸಬಹುದು',
    howUsed: 'ನಾವು ಫೋಟೋಗಳನ್ನು ಹೇಗೆ ಬಳಸುತ್ತೇವೆ: ನಮ್ಮ <link>ಗೌಪ್ಯತಾ ಸೂಚನೆ</link>.',
  },
});
