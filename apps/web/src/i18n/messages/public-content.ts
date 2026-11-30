// The CMS's pages: cost guides, material guides, ideas and project galleries. Only the frame is
// here; the CMS's titles, bodies and price ranges stay as written.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const publicContent = defineCatalogue('publicContent', {
  en: {
    costGuide: 'Cost guide',
    costGuideIn: 'Cost guide · {city}',
    reviewedDescription: '{title}: prices reviewed {date}.',
    pricesReviewed: 'Prices reviewed {date}',
    colWork: 'Work',
    colTypical: 'Typical price',
    range: '{min} to {max} per {unit}',
    materialGuide: 'Material guide',
    ideas: 'Ideas',
    project: 'Project',
    projectIn: 'Project · {place}',
  },
  hi: {
    costGuide: 'खर्च गाइड',
    costGuideIn: 'खर्च गाइड · {city}',
    reviewedDescription: '{title}: कीमतें {date} में जाँची गईं।',
    pricesReviewed: 'कीमतें {date} में जाँची गईं',
    colWork: 'काम',
    colTypical: 'आम कीमत',
    range: '{min} से {max} प्रति {unit}',
    materialGuide: 'सामग्री गाइड',
    ideas: 'आइडिया',
    project: 'प्रोजेक्ट',
    projectIn: 'प्रोजेक्ट · {place}',
  },
  kn: {
    costGuide: 'ಖರ್ಚಿನ ಮಾರ್ಗದರ್ಶಿ',
    costGuideIn: 'ಖರ್ಚಿನ ಮಾರ್ಗದರ್ಶಿ · {city}',
    reviewedDescription: '{title}: ಬೆಲೆಗಳನ್ನು {date} ರಲ್ಲಿ ಪರಿಶೀಲಿಸಲಾಗಿದೆ.',
    pricesReviewed: 'ಬೆಲೆಗಳನ್ನು {date} ರಲ್ಲಿ ಪರಿಶೀಲಿಸಲಾಗಿದೆ',
    colWork: 'ಕೆಲಸ',
    colTypical: 'ಸಾಮಾನ್ಯ ಬೆಲೆ',
    range: 'ಪ್ರತಿ {unit} ಗೆ {min} ರಿಂದ {max}',
    materialGuide: 'ಸಾಮಗ್ರಿ ಮಾರ್ಗದರ್ಶಿ',
    ideas: 'ಐಡಿಯಾಗಳು',
    project: 'ಪ್ರಾಜೆಕ್ಟ್',
    projectIn: 'ಪ್ರಾಜೆಕ್ಟ್ · {place}',
  },
});
