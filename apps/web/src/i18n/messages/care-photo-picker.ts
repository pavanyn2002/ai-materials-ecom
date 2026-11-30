// Picking photos for a claim or a review (components/account/photo-picker.tsx).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const carePhotoPicker = defineCatalogue('carePhotoPicker', {
  en: {
    uploaded: '{name}: uploaded',
    uploadingOne: '{name}: uploading…',
    notAdded: '{name}: not added. {problem}',
    remove: 'Remove',
    uploading: 'Uploading…',
    count: '{done} of up to {max} uploaded',
  },
  hi: {
    uploaded: '{name}: अपलोड हो गई',
    uploadingOne: '{name}: अपलोड हो रही है…',
    notAdded: '{name}: नहीं जुड़ी। {problem}',
    remove: 'हटाएँ',
    uploading: 'अपलोड हो रहा है…',
    count: 'अधिकतम {max} में से {done} अपलोड हुईं',
  },
  kn: {
    uploaded: '{name}: ಅಪ್‌ಲೋಡ್ ಆಗಿದೆ',
    uploadingOne: '{name}: ಅಪ್‌ಲೋಡ್ ಆಗುತ್ತಿದೆ…',
    notAdded: '{name}: ಸೇರಿಸಲಾಗಿಲ್ಲ. {problem}',
    remove: 'ತೆಗೆದುಹಾಕಿ',
    uploading: 'ಅಪ್‌ಲೋಡ್ ಆಗುತ್ತಿದೆ…',
    count: 'ಗರಿಷ್ಠ {max} ರಲ್ಲಿ {done} ಅಪ್‌ಲೋಡ್ ಆಗಿವೆ',
  },
});
