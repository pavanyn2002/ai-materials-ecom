// Shelves beside a product or the results: in-stock alternatives, sponsored results and the
// recommendation rails.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const discoverShelves = defineCatalogue('discoverShelves', {
  en: {
    inclGst: 'incl. GST',
    alternativesTitle: 'In-stock alternatives',
    alternativesLede:
      'Products that can stand in for this one, offered now for delivery to {where}.',
    swapLabel: 'Swap {line} for {card}',
    swap: 'Swap',
    sponsored: 'Sponsored',
    sponsoredResults: 'Sponsored results',
    sponsoredNote: 'Sellers pay for these places. <link>Why</link>',
    togetherTitle: 'Frequently bought together',
    togetherText: 'What other customers ordered with this, in stock now.',
    lookTitle: 'Complete the look',
    lookText: 'From other categories, to finish the room.',
  },
  hi: {
    inclGst: 'GST सहित',
    alternativesTitle: 'स्टॉक में मौजूद विकल्प',
    alternativesLede: 'ऐसे प्रोडक्ट जो इसकी जगह ले सकते हैं, अभी {where} पर डिलीवरी के लिए उपलब्ध।',
    swapLabel: '{line} की जगह {card} लें',
    swap: 'बदलें',
    sponsored: 'प्रायोजित',
    sponsoredResults: 'प्रायोजित नतीजे',
    sponsoredNote: 'इन जगहों के लिए विक्रेता भुगतान करते हैं। <link>क्यों</link>',
    togetherTitle: 'अक्सर साथ में खरीदे जाते हैं',
    togetherText: 'दूसरे ग्राहकों ने इसके साथ क्या ऑर्डर किया, अभी स्टॉक में।',
    lookTitle: 'लुक पूरा करें',
    lookText: 'दूसरी कैटेगरी से, कमरे को पूरा करने के लिए।',
  },
  kn: {
    inclGst: 'GST ಸೇರಿ',
    alternativesTitle: 'ಸ್ಟಾಕ್‌ನಲ್ಲಿರುವ ಪರ್ಯಾಯಗಳು',
    alternativesLede: 'ಇದರ ಬದಲಿಗೆ ಬಳಸಬಹುದಾದ ಉತ್ಪನ್ನಗಳು, ಈಗ {where} ಗೆ ಡೆಲಿವರಿಗಾಗಿ ಲಭ್ಯವಿವೆ.',
    swapLabel: '{line} ಬದಲಿಗೆ {card} ತೆಗೆದುಕೊಳ್ಳಿ',
    swap: 'ಬದಲಿಸಿ',
    sponsored: 'ಪ್ರಾಯೋಜಿತ',
    sponsoredResults: 'ಪ್ರಾಯೋಜಿತ ಫಲಿತಾಂಶಗಳು',
    sponsoredNote: 'ಈ ಸ್ಥಳಗಳಿಗೆ ಮಾರಾಟಗಾರರು ಹಣ ಪಾವತಿಸುತ್ತಾರೆ. <link>ಏಕೆ</link>',
    togetherTitle: 'ಹೆಚ್ಚಾಗಿ ಒಟ್ಟಿಗೆ ಖರೀದಿಸಲಾಗುತ್ತದೆ',
    togetherText: 'ಇತರ ಗ್ರಾಹಕರು ಇದರೊಂದಿಗೆ ಏನು ಆರ್ಡರ್ ಮಾಡಿದರು, ಈಗ ಸ್ಟಾಕ್‌ನಲ್ಲಿದೆ.',
    lookTitle: 'ಲುಕ್ ಪೂರ್ಣಗೊಳಿಸಿ',
    lookText: 'ಇತರ ವರ್ಗಗಳಿಂದ, ಕೋಣೆಯನ್ನು ಪೂರ್ಣಗೊಳಿಸಲು.',
  },
});
