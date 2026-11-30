// Why a BOQ file or one of its rows is refused, said in the buyer's browser before anything is sent.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountBoqFile = defineCatalogue('libAccountBoqFile', {
  en: {
    cellTooLong: 'the {column} is longer than {max} characters.',
    noItem: 'it does not say what the item is.',
    badQuantity: 'the quantity “{quantity}” is not a number above zero (at most 4 decimals).',
    noHeader:
      'There is no header row naming the item and quantity columns. Name them item, size, quantity, unit and room (or description, qty, uom and area).',
    noRows: 'There is a header but no rows under it.',
    tooManyRows: 'A BOQ has at most {max} rows; this has {count}. Split it into two.',
    tooLarge: 'A BOQ file is at most {mb} MB.',
    empty: 'There is nothing in it.',
    unreadable:
      'This workbook cannot be read. Open it in Excel, save it again as .xlsx or CSV, and try again.',
  },
  hi: {
    cellTooLong: '{column} {max} अक्षरों से लंबा है।',
    noItem: 'इसमें यह नहीं लिखा कि सामान क्या है।',
    badQuantity: 'मात्रा “{quantity}” शून्य से बड़ी संख्या नहीं है (ज़्यादा से ज़्यादा 4 दशमलव)।',
    noHeader:
      'सामान और मात्रा के कॉलम बताने वाली कोई हेडर पंक्ति नहीं है। उनके नाम item, size, quantity, unit और room (या description, qty, uom और area) रखें।',
    noRows: 'हेडर तो है, पर उसके नीचे कोई पंक्ति नहीं है।',
    tooManyRows:
      'एक BOQ में ज़्यादा से ज़्यादा {max} पंक्तियाँ होती हैं; इसमें {count} हैं। इसे दो में बाँटें।',
    tooLarge: 'BOQ फ़ाइल ज़्यादा से ज़्यादा {mb} MB की हो सकती है।',
    empty: 'इसमें कुछ भी नहीं है।',
    unreadable:
      'यह वर्कबुक पढ़ी नहीं जा सकती। इसे Excel में खोलें, फिर से .xlsx या CSV के रूप में सेव करें, और दोबारा कोशिश करें।',
  },
  kn: {
    cellTooLong: '{column} {max} ಅಕ್ಷರಗಳಿಗಿಂತ ಉದ್ದವಿದೆ.',
    noItem: 'ಇದರಲ್ಲಿ ವಸ್ತು ಯಾವುದು ಎಂದು ಹೇಳಿಲ್ಲ.',
    badQuantity: 'ಪ್ರಮಾಣ “{quantity}” ಸೊನ್ನೆಗಿಂತ ದೊಡ್ಡ ಸಂಖ್ಯೆಯಲ್ಲ (ಗರಿಷ್ಠ 4 ದಶಮಾಂಶಗಳು).',
    noHeader:
      'ವಸ್ತು ಮತ್ತು ಪ್ರಮಾಣದ ಕಾಲಂಗಳನ್ನು ಹೆಸರಿಸುವ ಹೆಡರ್ ಸಾಲು ಇಲ್ಲ. ಅವುಗಳಿಗೆ item, size, quantity, unit ಮತ್ತು room (ಅಥವಾ description, qty, uom ಮತ್ತು area) ಎಂದು ಹೆಸರಿಡಿ.',
    noRows: 'ಹೆಡರ್ ಇದೆ, ಆದರೆ ಅದರ ಕೆಳಗೆ ಯಾವುದೇ ಸಾಲುಗಳಿಲ್ಲ.',
    tooManyRows:
      'ಒಂದು BOQ ನಲ್ಲಿ ಗರಿಷ್ಠ {max} ಸಾಲುಗಳಿರುತ್ತವೆ; ಇದರಲ್ಲಿ {count} ಇವೆ. ಇದನ್ನು ಎರಡಾಗಿ ವಿಭಜಿಸಿ.',
    tooLarge: 'BOQ ಫೈಲ್ ಗರಿಷ್ಠ {mb} MB ಇರಬಹುದು.',
    empty: 'ಇದರಲ್ಲಿ ಏನೂ ಇಲ್ಲ.',
    unreadable:
      'ಈ ವರ್ಕ್‌ಬುಕ್ ಓದಲು ಆಗುತ್ತಿಲ್ಲ. ಇದನ್ನು Excel ನಲ್ಲಿ ತೆರೆಯಿರಿ, ಮತ್ತೆ .xlsx ಅಥವಾ CSV ಆಗಿ ಸೇವ್ ಮಾಡಿ, ಮತ್ತು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  },
});
