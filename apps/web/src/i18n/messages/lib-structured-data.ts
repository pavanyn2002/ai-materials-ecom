// The words content pages' JSON-LD carries of our own (lib/structured-data.ts).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libStructuredData = defineCatalogue('libStructuredData', {
  en: {
    venueTba: 'To be announced',
  },
  hi: {
    venueTba: 'घोषणा बाद में होगी',
  },
  kn: {
    venueTba: 'ನಂತರ ತಿಳಿಸಲಾಗುವುದು',
  },
});
