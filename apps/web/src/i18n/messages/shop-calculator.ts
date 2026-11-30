// The product page's calculator form: its fields, their hints, and what it cannot work out.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const shopCalculator = defineCatalogue('shopCalculator', {
  en: {
    missing:
      'We cannot work this out for {title} yet: the catalogue does not give its {missing}. <link>Ask us to call</link> and we will measure.',
    or: ' or ',
    wallArea: 'Wall area',
    area: 'Area',
    unit: 'Unit',
    sqft: 'sq ft',
    sqm: 'sq m',
    coats: 'Coats',
    coatsHint: '(1 to {max}; {fallback} if empty)',
    wastage: 'Extra for cuts and breakage, %',
    wastageHint:
      '(0 to {max}; {fallback} if empty{tiles, select, yes {, 15 for diagonal or herringbone} other {}})',
    tile: 'The tile, in mm',
    length: 'Length',
    width: 'Width',
    thickness: 'Thickness',
    joint: 'Joint',
    jointHint: '({fallback} if empty)',
    workItOut: 'Work it out',
    price: 'Price {count}',
  },
  hi: {
    missing:
      'हम अभी {title} के लिए यह हिसाब नहीं लगा सकते: कैटलॉग में इसका {missing} नहीं दिया है। <link>हमसे कॉल करने को कहें</link> और हम नाप लेंगे।',
    or: ' या ',
    wallArea: 'दीवार का क्षेत्रफल',
    area: 'क्षेत्रफल',
    unit: 'इकाई',
    sqft: 'वर्ग फ़ुट',
    sqm: 'वर्ग मीटर',
    coats: 'कोट',
    coatsHint: '(1 से {max}; खाली हो तो {fallback})',
    wastage: 'कटाई और टूट-फूट के लिए अतिरिक्त, %',
    wastageHint:
      '(0 से {max}; खाली हो तो {fallback}{tiles, select, yes {, तिरछी या हेरिंगबोन बिछाई के लिए 15} other {}})',
    tile: 'टाइल, mm में',
    length: 'लंबाई',
    width: 'चौड़ाई',
    thickness: 'मोटाई',
    joint: 'जोड़',
    jointHint: '(खाली हो तो {fallback})',
    workItOut: 'हिसाब लगाएँ',
    price: '{count} की कीमत देखें',
  },
  kn: {
    missing:
      'ನಾವು ಇನ್ನೂ {title} ಗೆ ಇದನ್ನು ಲೆಕ್ಕ ಹಾಕಲಾಗುವುದಿಲ್ಲ: ಕ್ಯಾಟಲಾಗ್ ಅದರ {missing} ನೀಡಿಲ್ಲ. <link>ನಮಗೆ ಕರೆ ಮಾಡಲು ಹೇಳಿ</link>, ನಾವು ಅಳತೆ ಮಾಡುತ್ತೇವೆ.',
    or: ' ಅಥವಾ ',
    wallArea: 'ಗೋಡೆಯ ವಿಸ್ತೀರ್ಣ',
    area: 'ವಿಸ್ತೀರ್ಣ',
    unit: 'ಘಟಕ',
    sqft: 'ಚದರ ಅಡಿ',
    sqm: 'ಚದರ ಮೀಟರ್',
    coats: 'ಕೋಟ್‌ಗಳು',
    coatsHint: '(1 ರಿಂದ {max}; ಖಾಲಿ ಇದ್ದರೆ {fallback})',
    wastage: 'ಕತ್ತರಿಸುವಿಕೆ ಮತ್ತು ಒಡೆಯುವಿಕೆಗೆ ಹೆಚ್ಚುವರಿ, %',
    wastageHint:
      '(0 ರಿಂದ {max}; ಖಾಲಿ ಇದ್ದರೆ {fallback}{tiles, select, yes {, ಓರೆ ಅಥವಾ ಹೆರಿಂಗ್‌ಬೋನ್ ಹಾಸುವಿಕೆಗೆ 15} other {}})',
    tile: 'ಟೈಲ್, mm ನಲ್ಲಿ',
    length: 'ಉದ್ದ',
    width: 'ಅಗಲ',
    thickness: 'ದಪ್ಪ',
    joint: 'ಜೋಡಣೆ',
    jointHint: '(ಖಾಲಿ ಇದ್ದರೆ {fallback})',
    workItOut: 'ಲೆಕ್ಕ ಹಾಕಿ',
    price: '{count} ಬೆಲೆ ನೋಡಿ',
  },
});
