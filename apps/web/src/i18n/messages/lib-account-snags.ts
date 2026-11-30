// A project's quality section in words (lib/account/snags.ts): snag states, the last check.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountSnags = defineCatalogue('libAccountSnags', {
  en: {
    'state.open': 'Open: with your contractor',
    'state.fixed': 'Fixed: check it and verify',
    'state.closed': 'Verified',
    'state.accepted': 'Accepted by you as it is',
    'state.withdrawn': 'Withdrawn',
    checkLine:
      '{kind, select, handover {Handover check} other {Quality check}} {date}: {passed} passed, {failed} failed',
  },
  hi: {
    'state.open': 'खुला: आपके ठेकेदार के पास',
    'state.fixed': 'ठीक किया गया: इसे जाँचें और पुष्टि करें',
    'state.closed': 'पुष्टि हो गई',
    'state.accepted': 'आपने जैसा है वैसा स्वीकार किया',
    'state.withdrawn': 'वापस लिया गया',
    checkLine:
      '{kind, select, handover {हैंडओवर जाँच} other {गुणवत्ता जाँच}} {date}: {passed} पास, {failed} फ़ेल',
  },
  kn: {
    'state.open': 'ತೆರೆದಿದೆ: ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರ ಬಳಿ',
    'state.fixed': 'ಸರಿಪಡಿಸಲಾಗಿದೆ: ಪರಿಶೀಲಿಸಿ ಮತ್ತು ದೃಢೀಕರಿಸಿ',
    'state.closed': 'ದೃಢೀಕರಿಸಲಾಗಿದೆ',
    'state.accepted': 'ಇದ್ದಂತೆಯೇ ನೀವು ಒಪ್ಪಿಕೊಂಡಿದ್ದೀರಿ',
    'state.withdrawn': 'ಹಿಂಪಡೆಯಲಾಗಿದೆ',
    checkLine:
      '{kind, select, handover {ಹಸ್ತಾಂತರ ಪರಿಶೀಲನೆ} other {ಗುಣಮಟ್ಟ ಪರಿಶೀಲನೆ}} {date}: {passed} ಉತ್ತೀರ್ಣ, {failed} ಅನುತ್ತೀರ್ಣ',
  },
});
