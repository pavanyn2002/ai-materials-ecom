// Staging's banner (docs/design/adaptability.md §10.4, R3-39): shown on staging only.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const environment = defineCatalogue('environment', {
  en: {
    stagingBanner: 'Staging — test data. Nothing here is real.',
  },
  hi: {
    stagingBanner: 'स्टेजिंग — परीक्षण डेटा। यहाँ कुछ भी असली नहीं है।',
  },
  kn: {
    stagingBanner: 'ಸ್ಟೇಜಿಂಗ್ — ಪರೀಕ್ಷಾ ಡೇಟಾ. ಇಲ್ಲಿ ಯಾವುದೂ ನಿಜವಲ್ಲ.',
  },
});
