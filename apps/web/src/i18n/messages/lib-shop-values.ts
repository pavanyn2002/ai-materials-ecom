// Catalogue values in words (lib/storefront/values.ts): yes and no, and the units numbers carry.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopValues = defineCatalogue('libShopValues', {
  en: {
    yes: 'Yes',
    no: 'No',
    sqft: 'sq ft',
    sqm: 'sq m',
    m2: 'm²',
    l: 'litres',
    ml: 'ml',
    pcs: 'pieces',
  },
  hi: {
    yes: 'हाँ',
    no: 'नहीं',
    sqft: 'वर्ग फ़ुट',
    sqm: 'वर्ग मीटर',
    m2: 'm²',
    l: 'लीटर',
    ml: 'मि.ली.',
    pcs: 'पीस',
  },
  kn: {
    yes: 'ಹೌದು',
    no: 'ಇಲ್ಲ',
    sqft: 'ಚದರ ಅಡಿ',
    sqm: 'ಚದರ ಮೀಟರ್',
    m2: 'm²',
    l: 'ಲೀಟರ್',
    ml: 'ಮಿ.ಲೀ.',
    pcs: 'ತುಂಡುಗಳು',
  },
});
