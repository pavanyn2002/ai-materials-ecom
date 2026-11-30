// Showroom pieces: the money line's track (funded, held, released).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const publicShowroom = defineCatalogue('publicShowroom', {
  en: {
    funded: 'Funded',
    held: 'Held',
    released: 'Released',
  },
  hi: {
    funded: 'जमा हुआ',
    held: 'रोका गया',
    released: 'जारी हुआ',
  },
  kn: {
    funded: 'ಜಮೆಯಾಗಿದೆ',
    held: 'ತಡೆಹಿಡಿಯಲಾಗಿದೆ',
    released: 'ಬಿಡುಗಡೆಯಾಗಿದೆ',
  },
});
