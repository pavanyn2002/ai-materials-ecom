// A line's published offerings on its service page (components/enquiry-offerings.tsx;
// adaptability.md §5.2). Hindi and Kannada: machine drafts for the owner's translator to review
// (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const publicEnquiries = defineCatalogue('publicEnquiries', {
  en: {
    title: '{line} you can enquire about',
    lede: 'Each is listed by a verified partner. Enquire, book a visit at a time that suits you, and book it here.',
    price: '{amount}, GST included',
    noPrice: 'Price on enquiry',
    enquire: 'Enquire',
    enquireAbout: 'Enquire about {title}',
    // TC-06 (service-licences.md SL7): the platform's own registration as an agent.
    reraLine: 'RERA agent registration: {number} ({state})',
    reraLabel: 'Our RERA agent registrations',
    // FG-04 (RERA Act s.11(2)): the promoter's project registration on its listing.
    reraProject: 'RERA project registration: {number}',
    reraExempt_resale: 'A resale: not a RERA-registered project',
    reraExempt_small_project: 'Below the size RERA registers',
  },
  hi: {
    title: '{line} जिनके बारे में आप पूछ सकते हैं',
    lede: 'हर एक को किसी सत्यापित पार्टनर ने सूचीबद्ध किया है। पूछताछ करें, अपनी सुविधा के समय विज़िट बुक करें, और यहीं बुक करें।',
    price: '{amount}, GST सहित',
    noPrice: 'कीमत पूछने पर',
    enquire: 'पूछताछ करें',
    enquireAbout: '{title} के बारे में पूछताछ करें',
    reraLine: 'RERA एजेंट पंजीकरण: {number} ({state})',
    reraLabel: 'हमारे RERA एजेंट पंजीकरण',
    reraProject: 'RERA प्रोजेक्ट पंजीकरण: {number}',
    reraExempt_resale: 'दोबारा बिक्री: RERA-पंजीकृत प्रोजेक्ट नहीं',
    reraExempt_small_project: 'RERA पंजीकरण के आकार से छोटा',
  },
  kn: {
    title: 'ನೀವು ವಿಚಾರಿಸಬಹುದಾದ {line}',
    lede: 'ಪ್ರತಿಯೊಂದನ್ನೂ ಪರಿಶೀಲಿತ ಪಾಲುದಾರರು ಪಟ್ಟಿ ಮಾಡಿದ್ದಾರೆ. ವಿಚಾರಿಸಿ, ನಿಮಗೆ ಅನುಕೂಲವಾದ ಸಮಯಕ್ಕೆ ಭೇಟಿ ಬುಕ್ ಮಾಡಿ, ಮತ್ತು ಇಲ್ಲೇ ಬುಕ್ ಮಾಡಿ.',
    price: '{amount}, GST ಸೇರಿ',
    noPrice: 'ಬೆಲೆ ವಿಚಾರಿಸಿದಾಗ',
    enquire: 'ವಿಚಾರಿಸಿ',
    enquireAbout: '{title} ಬಗ್ಗೆ ವಿಚಾರಿಸಿ',
    reraLine: 'RERA ಏಜೆಂಟ್ ನೋಂದಣಿ: {number} ({state})',
    reraLabel: 'ನಮ್ಮ RERA ಏಜೆಂಟ್ ನೋಂದಣಿಗಳು',
    reraProject: 'RERA ಯೋಜನೆ ನೋಂದಣಿ: {number}',
    reraExempt_resale: 'ಮರುಮಾರಾಟ: RERA-ನೋಂದಾಯಿತ ಯೋಜನೆ ಅಲ್ಲ',
    reraExempt_small_project: 'RERA ನೋಂದಣಿಯ ಗಾತ್ರಕ್ಕಿಂತ ಚಿಕ್ಕದು',
  },
});
