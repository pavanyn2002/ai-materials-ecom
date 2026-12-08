// Small customer-area parts used on many pages: the self-refreshing note, the copy button, the GST fill note and the capped-list note.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountCommonWidgets = defineCatalogue('accountCommonWidgets', {
  en: {
    refreshStopped: 'Reload the page to see the latest.',
    refreshing: 'This page updates by itself.',
    copied: 'Copied',
    copiedSaid: 'Copied.',
    copyFailed: 'This browser would not copy it; select the link and copy it instead.',
    gstNothingFilled: 'Nothing filled. {text}',
    fromGst: 'From the GST records',
    newestOnly: 'Showing the newest {n}; older ones are not listed here.',
  },
  hi: {
    refreshStopped: 'नई जानकारी देखने के लिए पेज फिर से लोड करें।',
    refreshing: 'यह पेज अपने आप अपडेट होता है।',
    copied: 'कॉपी हो गया',
    copiedSaid: 'कॉपी हो गया।',
    copyFailed: 'यह ब्राउज़र इसे कॉपी नहीं कर पाया; लिंक चुनकर खुद कॉपी करें।',
    gstNothingFilled: 'कुछ नहीं भरा गया। {text}',
    fromGst: 'GST रिकॉर्ड से',
    newestOnly: 'सबसे नए {n} दिखाए जा रहे हैं; पुराने यहाँ नहीं दिखते।',
  },
  kn: {
    refreshStopped: 'ಇತ್ತೀಚಿನದನ್ನು ನೋಡಲು ಪುಟವನ್ನು ಮತ್ತೆ ಲೋಡ್ ಮಾಡಿ.',
    refreshing: 'ಈ ಪುಟ ತಾನಾಗಿಯೇ ಅಪ್‌ಡೇಟ್ ಆಗುತ್ತದೆ.',
    copied: 'ನಕಲಿಸಲಾಗಿದೆ',
    copiedSaid: 'ನಕಲಿಸಲಾಗಿದೆ.',
    copyFailed: 'ಈ ಬ್ರೌಸರ್ ಇದನ್ನು ನಕಲಿಸಲಿಲ್ಲ; ಲಿಂಕ್ ಆಯ್ಕೆಮಾಡಿ ನೀವೇ ನಕಲಿಸಿ.',
    gstNothingFilled: 'ಏನನ್ನೂ ತುಂಬಿಲ್ಲ. {text}',
    fromGst: 'GST ದಾಖಲೆಗಳಿಂದ',
    newestOnly: 'ಹೊಸದಾದ {n} ತೋರಿಸಲಾಗುತ್ತಿದೆ; ಹಳೆಯವು ಇಲ್ಲಿ ಕಾಣುವುದಿಲ್ಲ.',
  },
});
