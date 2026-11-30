// The customer's projects list (account/projects): the greeting, the empty state, each row.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsList = defineCatalogue('projectsList', {
  en: {
    title: 'Your projects',
    helloName: 'Hello, {name}',
    hello: 'Hello',
    start: 'Start a project',
    loadFailed: 'We could not load your projects; refresh to try again.',
    emptyTitle: 'No projects yet',
    emptyBody:
      'Tell us what you want done. We inspect the site, invite checked contractors to quote, and hold your money until each stage is done.',
    listLabel: 'Projects',
    meta: '{city} · asked {date}',
  },
  hi: {
    title: 'आपके प्रोजेक्ट',
    helloName: 'नमस्ते, {name}',
    hello: 'नमस्ते',
    start: 'प्रोजेक्ट शुरू करें',
    loadFailed: 'हम आपके प्रोजेक्ट लोड नहीं कर सके; फिर से कोशिश करने के लिए पेज रीफ़्रेश करें।',
    emptyTitle: 'अभी कोई प्रोजेक्ट नहीं',
    emptyBody:
      'हमें बताइए कि आप कौन-सा काम करवाना चाहते हैं। हम साइट का निरीक्षण करते हैं, जाँचे-परखे ठेकेदारों को कोटेशन देने के लिए बुलाते हैं, और हर चरण पूरा होने तक आपका पैसा रोककर रखते हैं।',
    listLabel: 'प्रोजेक्ट',
    meta: '{city} · {date} को माँगा गया',
  },
  kn: {
    title: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗಳು',
    helloName: 'ನಮಸ್ಕಾರ, {name}',
    hello: 'ನಮಸ್ಕಾರ',
    start: 'ಪ್ರಾಜೆಕ್ಟ್ ಆರಂಭಿಸಿ',
    loadFailed:
      'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗಳನ್ನು ಲೋಡ್ ಮಾಡಲು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಲು ಪುಟವನ್ನು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    emptyTitle: 'ಇನ್ನೂ ಯಾವುದೇ ಪ್ರಾಜೆಕ್ಟ್ ಇಲ್ಲ',
    emptyBody:
      'ನಿಮಗೆ ಯಾವ ಕೆಲಸ ಆಗಬೇಕು ಎಂದು ತಿಳಿಸಿ. ನಾವು ಸೈಟ್ ಅನ್ನು ಪರಿಶೀಲಿಸುತ್ತೇವೆ, ಪರಿಶೀಲಿತ ಗುತ್ತಿಗೆದಾರರನ್ನು ಕೊಟೇಶನ್ ನೀಡಲು ಆಹ್ವಾನಿಸುತ್ತೇವೆ, ಮತ್ತು ಪ್ರತಿ ಹಂತ ಮುಗಿಯುವವರೆಗೆ ನಿಮ್ಮ ಹಣವನ್ನು ತಡೆಹಿಡಿಯುತ್ತೇವೆ.',
    listLabel: 'ಪ್ರಾಜೆಕ್ಟ್‌ಗಳು',
    meta: '{city} · {date} ರಂದು ಕೇಳಲಾಗಿದೆ',
  },
});
