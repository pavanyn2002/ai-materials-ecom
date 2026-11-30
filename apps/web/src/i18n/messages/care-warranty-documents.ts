// The documents a customer keeps on a warranty (components/account/warranty-documents.tsx).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const careWarrantyDocuments = defineCatalogue('careWarrantyDocuments', {
  en: {
    title: 'Your documents',
    empty: 'Keep the warranty card or the bill here, so it is to hand when you need it.',
    listLabel: 'Documents',
    document: 'Document {n}',
    documentProcessing: 'Document {n} (processing)',
    remove: 'Remove',
    addLabel: 'Add a document (PDF, JPEG or PNG, up to 10 MB)',
    uploading: 'Uploading…',
    saving: 'Saving…',
  },
  hi: {
    title: 'आपके दस्तावेज़',
    empty: 'वारंटी कार्ड या बिल यहाँ रखें, ताकि ज़रूरत पड़ने पर वह हाथ में रहे।',
    listLabel: 'दस्तावेज़',
    document: 'दस्तावेज़ {n}',
    documentProcessing: 'दस्तावेज़ {n} (तैयार हो रहा है)',
    remove: 'हटाएँ',
    addLabel: 'दस्तावेज़ जोड़ें (PDF, JPEG या PNG, 10 MB तक)',
    uploading: 'अपलोड हो रहा है…',
    saving: 'सहेजा जा रहा है…',
  },
  kn: {
    title: 'ನಿಮ್ಮ ದಾಖಲೆಗಳು',
    empty: 'ವಾರಂಟಿ ಕಾರ್ಡ್ ಅಥವಾ ಬಿಲ್ ಅನ್ನು ಇಲ್ಲಿ ಇರಿಸಿ, ಬೇಕಾದಾಗ ಕೈಗೆ ಸಿಗುವಂತೆ.',
    listLabel: 'ದಾಖಲೆಗಳು',
    document: 'ದಾಖಲೆ {n}',
    documentProcessing: 'ದಾಖಲೆ {n} (ಸಿದ್ಧಪಡಿಸಲಾಗುತ್ತಿದೆ)',
    remove: 'ತೆಗೆದುಹಾಕಿ',
    addLabel: 'ದಾಖಲೆ ಸೇರಿಸಿ (PDF, JPEG ಅಥವಾ PNG, 10 MB ವರೆಗೆ)',
    uploading: 'ಅಪ್‌ಲೋಡ್ ಆಗುತ್ತಿದೆ…',
    saving: 'ಉಳಿಸಲಾಗುತ್ತಿದೆ…',
  },
});
