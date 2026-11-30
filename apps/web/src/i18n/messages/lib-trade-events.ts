// Trade events in words (lib/trade-events.ts): an event's kind, where it happens, the RSVP's outcome.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libTradeEvents = defineCatalogue('libTradeEvents', {
  en: {
    kind_event: 'Event',
    kind_launch: 'Product launch',
    kind_training: 'Training',
    online: 'Online',
    venueTba: 'Venue to be announced',
    rsvpSent: 'We have your RSVP. We will call you if anything changes.',
    rsvpClosed: 'This event has ended, so it takes no more RSVPs.',
    rsvpInvalid: 'Check your name and mobile number, and tick the box.',
  },
  hi: {
    kind_event: 'इवेंट',
    kind_launch: 'उत्पाद लॉन्च',
    kind_training: 'प्रशिक्षण',
    online: 'ऑनलाइन',
    venueTba: 'स्थान की घोषणा बाद में होगी',
    rsvpSent: 'हमें आपका RSVP मिल गया। कुछ भी बदला तो हम आपको कॉल करेंगे।',
    rsvpClosed: 'यह इवेंट खत्म हो गया है, इसलिए अब इसमें RSVP नहीं लिए जाते।',
    rsvpInvalid: 'अपना नाम और मोबाइल नंबर जाँचें, और बॉक्स पर टिक करें।',
  },
  kn: {
    kind_event: 'ಕಾರ್ಯಕ್ರಮ',
    kind_launch: 'ಉತ್ಪನ್ನ ಬಿಡುಗಡೆ',
    kind_training: 'ತರಬೇತಿ',
    online: 'ಆನ್‌ಲೈನ್',
    venueTba: 'ಸ್ಥಳವನ್ನು ನಂತರ ತಿಳಿಸಲಾಗುವುದು',
    rsvpSent: 'ನಿಮ್ಮ RSVP ನಮಗೆ ತಲುಪಿದೆ. ಏನಾದರೂ ಬದಲಾದರೆ ನಾವು ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತೇವೆ.',
    rsvpClosed: 'ಈ ಕಾರ್ಯಕ್ರಮ ಮುಗಿದಿದೆ, ಆದ್ದರಿಂದ ಇನ್ನು RSVP ತೆಗೆದುಕೊಳ್ಳುವುದಿಲ್ಲ.',
    rsvpInvalid: 'ನಿಮ್ಮ ಹೆಸರು ಮತ್ತು ಮೊಬೈಲ್ ಸಂಖ್ಯೆ ಪರಿಶೀಲಿಸಿ, ಮತ್ತು ಬಾಕ್ಸ್ ಟಿಕ್ ಮಾಡಿ.',
  },
});
