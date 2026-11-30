// The shop's frame and its product cards: the breadcrumb, a card's price note and a missing photo.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const shopFrame = defineCatalogue('shopFrame', {
  en: {
    materials: 'Materials',
    breadcrumb: 'Breadcrumb',
    noPhoto: 'No photo yet',
    inclGst: 'incl. GST',
  },
  hi: {
    materials: 'सामग्री',
    breadcrumb: 'आप यहाँ हैं',
    noPhoto: 'अभी फ़ोटो नहीं है',
    inclGst: 'GST सहित',
  },
  kn: {
    materials: 'ಸಾಮಗ್ರಿಗಳು',
    breadcrumb: 'ನೀವು ಇಲ್ಲಿದ್ದೀರಿ',
    noPhoto: 'ಇನ್ನೂ ಫೋಟೋ ಇಲ್ಲ',
    inclGst: 'GST ಸೇರಿ',
  },
});
