// What a payment charges, line by line, before the customer pays (components/account/charge-lines;
// consumer-protection-2026.md CP7): the work or the milestone, the platform fee, a credit, the total.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountChargeLines = defineCatalogue('accountChargeLines', {
  en: {
    label: 'What you pay',
    work: 'The work, with GST',
    milestone: 'This milestone',
    installation: 'Installation, with GST',
    visits: 'The visits’ work, with GST',
    platformFee: '{brand}’s platform fee',
    platformFeeGst: 'GST on the platform fee',
    platformFeeWithGst: '{brand}’s platform fee, with GST',
    inspectionCredit: 'Inspection fee already paid',
    less: '− {amount}',
    total: 'Total to pay',
  },
  hi: {
    label: 'आप क्या चुकाते हैं',
    work: 'काम, GST सहित',
    milestone: 'यह माइलस्टोन',
    installation: 'इंस्टॉलेशन, GST सहित',
    visits: 'विज़िट का काम, GST सहित',
    platformFee: '{brand} का प्लेटफ़ॉर्म शुल्क',
    platformFeeGst: 'प्लेटफ़ॉर्म शुल्क पर GST',
    platformFeeWithGst: '{brand} का प्लेटफ़ॉर्म शुल्क, GST सहित',
    inspectionCredit: 'पहले से चुकाया गया निरीक्षण शुल्क',
    less: '− {amount}',
    total: 'कुल भुगतान',
  },
  kn: {
    label: 'ನೀವು ಏನು ಪಾವತಿಸುತ್ತೀರಿ',
    work: 'ಕೆಲಸ, GST ಸೇರಿ',
    milestone: 'ಈ ಮೈಲ್‌ಸ್ಟೋನ್',
    installation: 'ಅಳವಡಿಕೆ, GST ಸೇರಿ',
    visits: 'ಭೇಟಿಗಳ ಕೆಲಸ, GST ಸೇರಿ',
    platformFee: '{brand} ನ ಪ್ಲಾಟ್‌ಫಾರ್ಮ್ ಶುಲ್ಕ',
    platformFeeGst: 'ಪ್ಲಾಟ್‌ಫಾರ್ಮ್ ಶುಲ್ಕದ ಮೇಲಿನ GST',
    platformFeeWithGst: '{brand} ನ ಪ್ಲಾಟ್‌ಫಾರ್ಮ್ ಶುಲ್ಕ, GST ಸೇರಿ',
    inspectionCredit: 'ಈಗಾಗಲೇ ಪಾವತಿಸಿದ ತಪಾಸಣಾ ಶುಲ್ಕ',
    less: '− {amount}',
    total: 'ಒಟ್ಟು ಪಾವತಿ',
  },
});
