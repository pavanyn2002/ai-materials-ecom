// A professional's public profile in words (lib/pros.ts): the share card, facts, the business and
// its reviews.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libPros = defineCatalogue('libPros', {
  en: {
    completed: '{n, plural, =1 {# project} other {# projects}} completed',
    rated: 'Rated {average} out of 5 from {n, plural, =1 {# review} other {# reviews}}',
    styleCount: '{label} ({n, plural, =1 {# project} other {# projects}})',
    factProjects: '{n, plural, =1 {project} other {projects}} completed with us',
    factYears: '{n, plural, =1 {year in business} other {years in business}}',
    factPincodes: '{n, plural, =1 {PIN code served} other {PIN codes served}}',
    businessName: 'Business name',
    gst: 'GST',
    registered: 'Registered, GSTIN {gstin}',
    notRegistered: 'Not registered: labour-only work, with materials bought through us',
    notRegisteredUdyam:
      'Not registered: labour-only work, with materials bought through us. Udyam {udyam}',
    registeredAddress: 'Registered address',
    businessAddress: 'Business address',
    ratingSummary: '{average} from {n, plural, =1 {# review} other {# reviews}}',
    kind_quick_job: 'Verified quick job',
    kind_project: 'Verified project',
  },
  hi: {
    completed: '{n, plural, =1 {# प्रोजेक्ट} other {# प्रोजेक्ट}} पूरे किए',
    rated: '{n, plural, =1 {# समीक्षा} other {# समीक्षाओं}} से 5 में से {average} रेटिंग',
    styleCount: '{label} ({n, plural, =1 {# प्रोजेक्ट} other {# प्रोजेक्ट}})',
    factProjects: '{n, plural, =1 {प्रोजेक्ट} other {प्रोजेक्ट}} हमारे साथ पूरे किए',
    factYears: '{n, plural, =1 {साल का कारोबार} other {साल का कारोबार}}',
    factPincodes: '{n, plural, =1 {PIN कोड पर सेवा} other {PIN कोड पर सेवा}}',
    businessName: 'व्यवसाय का नाम',
    gst: 'GST',
    registered: 'पंजीकृत, GSTIN {gstin}',
    notRegistered: 'पंजीकृत नहीं: केवल श्रम का काम, सामग्री हमारे ज़रिए खरीदी जाती है',
    notRegisteredUdyam:
      'पंजीकृत नहीं: केवल श्रम का काम, सामग्री हमारे ज़रिए खरीदी जाती है। उद्यम {udyam}',
    registeredAddress: 'पंजीकृत पता',
    businessAddress: 'व्यवसाय का पता',
    ratingSummary: '{n, plural, =1 {# समीक्षा} other {# समीक्षाओं}} से {average}',
    kind_quick_job: 'सत्यापित छोटा काम',
    kind_project: 'सत्यापित प्रोजेक्ट',
  },
  kn: {
    completed: '{n, plural, =1 {# ಪ್ರಾಜೆಕ್ಟ್} other {# ಪ್ರಾಜೆಕ್ಟ್‌ಗಳು}} ಪೂರ್ಣಗೊಂಡಿವೆ',
    rated: '{n, plural, =1 {# ವಿಮರ್ಶೆಯಿಂದ} other {# ವಿಮರ್ಶೆಗಳಿಂದ}} 5 ರಲ್ಲಿ {average} ರೇಟಿಂಗ್',
    styleCount: '{label} ({n, plural, =1 {# ಪ್ರಾಜೆಕ್ಟ್} other {# ಪ್ರಾಜೆಕ್ಟ್‌ಗಳು}})',
    factProjects: '{n, plural, =1 {ಪ್ರಾಜೆಕ್ಟ್} other {ಪ್ರಾಜೆಕ್ಟ್‌ಗಳು}} ನಮ್ಮೊಂದಿಗೆ ಪೂರ್ಣಗೊಂಡಿವೆ',
    factYears: '{n, plural, =1 {ವರ್ಷದ ವ್ಯವಹಾರ} other {ವರ್ಷಗಳ ವ್ಯವಹಾರ}}',
    factPincodes: '{n, plural, =1 {PIN ಕೋಡ್‌ಗೆ ಸೇವೆ} other {PIN ಕೋಡ್‌ಗಳಿಗೆ ಸೇವೆ}}',
    businessName: 'ವ್ಯಾಪಾರದ ಹೆಸರು',
    gst: 'GST',
    registered: 'ನೋಂದಾಯಿತ, GSTIN {gstin}',
    notRegistered: 'ನೋಂದಾಯಿತವಲ್ಲ: ಕೇವಲ ಕಾರ್ಮಿಕ ಕೆಲಸ, ಸಾಮಗ್ರಿಗಳನ್ನು ನಮ್ಮ ಮೂಲಕ ಖರೀದಿಸಲಾಗುತ್ತದೆ',
    notRegisteredUdyam:
      'ನೋಂದಾಯಿತವಲ್ಲ: ಕೇವಲ ಕಾರ್ಮಿಕ ಕೆಲಸ, ಸಾಮಗ್ರಿಗಳನ್ನು ನಮ್ಮ ಮೂಲಕ ಖರೀದಿಸಲಾಗುತ್ತದೆ. ಉದ್ಯಮ್ {udyam}',
    registeredAddress: 'ನೋಂದಾಯಿತ ವಿಳಾಸ',
    businessAddress: 'ವ್ಯವಹಾರ ವಿಳಾಸ',
    ratingSummary: '{n, plural, =1 {# ವಿಮರ್ಶೆಯಿಂದ} other {# ವಿಮರ್ಶೆಗಳಿಂದ}} {average}',
    kind_quick_job: 'ಪರಿಶೀಲಿತ ಸಣ್ಣ ಕೆಲಸ',
    kind_project: 'ಪರಿಶೀಲಿತ ಪ್ರಾಜೆಕ್ಟ್',
  },
});
