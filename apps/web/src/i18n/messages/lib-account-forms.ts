// The customer area's forms in words (lib/account/forms.ts): the states offered first.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountForms = defineCatalogue('libAccountForms', {
  en: {
    'state.KA': 'Karnataka',
    'state.TN': 'Tamil Nadu',
    'state.TG': 'Telangana',
    'state.MH': 'Maharashtra',
    'state.DL': 'Delhi',
    'state.KL': 'Kerala',
    'state.AP': 'Andhra Pradesh',
  },
  hi: {
    'state.KA': 'कर्नाटक',
    'state.TN': 'तमिलनाडु',
    'state.TG': 'तेलंगाना',
    'state.MH': 'महाराष्ट्र',
    'state.DL': 'दिल्ली',
    'state.KL': 'केरल',
    'state.AP': 'आंध्र प्रदेश',
  },
  kn: {
    'state.KA': 'ಕರ್ನಾಟಕ',
    'state.TN': 'ತಮಿಳುನಾಡು',
    'state.TG': 'ತೆಲಂಗಾಣ',
    'state.MH': 'ಮಹಾರಾಷ್ಟ್ರ',
    'state.DL': 'ದೆಹಲಿ',
    'state.KL': 'ಕೇರಳ',
    'state.AP': 'ಆಂಧ್ರ ಪ್ರದೇಶ',
  },
});
