// The customer's in-app notification centre (communications.md §7.1, TP-17): the page's own words;
// the list's are uiInbox's.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountInbox = defineCatalogue('accountInbox', {
  en: {
    metaTitle: 'Inbox',
    title: 'Inbox',
    lede: 'What we have told you about your projects, jobs and orders in the last six months.',
    settings: 'Notification settings',
    readFailed: 'Your notifications could not be read; try again.',
  },
  hi: {
    metaTitle: 'इनबॉक्स',
    title: 'इनबॉक्स',
    lede: 'पिछले छह महीनों में हमने आपको आपके प्रोजेक्ट, काम और ऑर्डर के बारे में जो बताया।',
    settings: 'सूचना की सेटिंग',
    readFailed: 'आपकी सूचनाएँ पढ़ी नहीं जा सकीं; फिर से कोशिश करें।',
  },
  kn: {
    metaTitle: 'ಇನ್‌ಬಾಕ್ಸ್',
    title: 'ಇನ್‌ಬಾಕ್ಸ್',
    lede: 'ಕಳೆದ ಆರು ತಿಂಗಳಲ್ಲಿ ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗಳು, ಕೆಲಸಗಳು ಮತ್ತು ಆರ್ಡರ್‌ಗಳ ಬಗ್ಗೆ ನಾವು ತಿಳಿಸಿದ್ದು.',
    settings: 'ಸೂಚನೆಯ ಸೆಟ್ಟಿಂಗ್‌ಗಳು',
    readFailed: 'ನಿಮ್ಮ ಸೂಚನೆಗಳನ್ನು ಓದಲಾಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  },
});
