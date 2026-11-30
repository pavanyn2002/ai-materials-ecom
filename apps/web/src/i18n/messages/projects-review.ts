// Reviewing a project once it is handed over (account/projects/[id]/review): its titles.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsReview = defineCatalogue('projectsReview', {
  en: {
    metaTitle: 'Review your project',
    reviewVendor: 'Review {vendor}',
    reviewWork: 'Review the work',
  },
  hi: {
    metaTitle: 'अपने प्रोजेक्ट की समीक्षा करें',
    reviewVendor: '{vendor} की समीक्षा करें',
    reviewWork: 'काम की समीक्षा करें',
  },
  kn: {
    metaTitle: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಅನ್ನು ವಿಮರ್ಶಿಸಿ',
    reviewVendor: '{vendor} ಅವರನ್ನು ವಿಮರ್ಶಿಸಿ',
    reviewWork: 'ಕೆಲಸವನ್ನು ವಿಮರ್ಶಿಸಿ',
  },
});
