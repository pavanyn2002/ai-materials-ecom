// Collections in words (lib/storefront/collections.ts): a product count, a plain description.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopCollections = defineCatalogue('libShopCollections', {
  en: {
    productCount: '{n, plural, =1 {{count} product} other {{count} products}}',
    description: '{title}: materials from checked sellers, priced with GST.',
  },
  hi: {
    productCount: '{n, plural, =1 {{count} उत्पाद} other {{count} उत्पाद}}',
    description: '{title}: जाँचे गए विक्रेताओं की सामग्री, GST सहित कीमत।',
  },
  kn: {
    productCount: '{n, plural, =1 {{count} ಉತ್ಪನ್ನ} other {{count} ಉತ್ಪನ್ನಗಳು}}',
    description: '{title}: ಪರಿಶೀಲಿತ ಮಾರಾಟಗಾರರ ಸಾಮಗ್ರಿಗಳು, GST ಸೇರಿ ಬೆಲೆ.',
  },
});
