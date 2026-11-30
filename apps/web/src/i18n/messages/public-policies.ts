// The policies' frame: the list of policies and each policy's rail (version, date, review state,
// sections). The policies' own text stays in English, which governs (i18n.md U11); outside English
// the pages say so.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const publicPolicies = defineCatalogue('publicPolicies', {
  en: {
    policies: 'Policies',
    metaDescription:
      "{brand}'s privacy notice, terms of use, refunds and cancellation, and how we rank.",
    lede: 'How we use your data, how the marketplace works, what comes back when you cancel, and how we rank.',
    versionLine: 'Version {version}, in force from {date}',
    versionLineReview: 'Version {version}, in force from {date} · under legal review',
    questionsTitle: 'Questions and grievances',
    officerLine:
      '{name}, {designation}, {entity}, {address} · <mail>{email}</mail>. See <link>how we handle grievances</link>.',
    englishNoteList:
      'Our policies are published in English. The English text is the one that applies.',
    policy: 'Policy',
    thisPolicy: 'This policy',
    version: 'Version',
    inForce: 'In force from',
    underReview: 'Under legal review: the wording may change before {brand} launches.',
    sections: 'Sections',
    allPolicies: 'All policies',
    // TC-01 (consumer-protection-2026.md CP10).
    selfAuditLine:
      'We check our own pages for dark patterns every year: <link>our self-audit</link>.',
    grievanceOfficer: 'Grievance Officer',
    englishNote: 'This policy is published in English. The English text is the one that applies.',
  },
  hi: {
    policies: 'नीतियाँ',
    metaDescription:
      '{brand} की गोपनीयता सूचना, उपयोग की शर्तें, रिफ़ंड और रद्दीकरण, और हम क्रम कैसे तय करते हैं।',
    lede: 'हम आपका डेटा कैसे इस्तेमाल करते हैं, मार्केटप्लेस कैसे काम करता है, रद्द करने पर क्या वापस मिलता है, और हम क्रम कैसे तय करते हैं।',
    versionLine: 'संस्करण {version}, {date} से लागू',
    versionLineReview: 'संस्करण {version}, {date} से लागू · कानूनी समीक्षा में',
    questionsTitle: 'सवाल और शिकायतें',
    officerLine:
      '{name}, {designation}, {entity}, {address} · <mail>{email}</mail>। देखें <link>हम शिकायतों को कैसे संभालते हैं</link>।',
    englishNoteList: 'हमारी नीतियाँ अंग्रेज़ी में प्रकाशित हैं। अंग्रेज़ी पाठ ही लागू होता है।',
    policy: 'नीति',
    thisPolicy: 'यह नीति',
    version: 'संस्करण',
    inForce: 'कब से लागू',
    underReview: 'कानूनी समीक्षा में: {brand} के लॉन्च से पहले शब्द बदल सकते हैं।',
    sections: 'हिस्से',
    allPolicies: 'सभी नीतियाँ',
    selfAuditLine:
      'हम हर साल अपने पन्नों में डार्क पैटर्न की जाँच करते हैं: <link>हमारा स्व-ऑडिट</link>।',
    grievanceOfficer: 'शिकायत अधिकारी',
    englishNote: 'यह नीति अंग्रेज़ी में प्रकाशित है। अंग्रेज़ी पाठ ही लागू होता है।',
  },
  kn: {
    policies: 'ನೀತಿಗಳು',
    metaDescription:
      '{brand} ನ ಗೌಪ್ಯತಾ ಸೂಚನೆ, ಬಳಕೆಯ ನಿಯಮಗಳು, ಮರುಪಾವತಿ ಮತ್ತು ರದ್ದತಿ, ಮತ್ತು ನಾವು ಕ್ರಮವನ್ನು ಹೇಗೆ ನಿರ್ಧರಿಸುತ್ತೇವೆ.',
    lede: 'ನಿಮ್ಮ ಡೇಟಾವನ್ನು ನಾವು ಹೇಗೆ ಬಳಸುತ್ತೇವೆ, ಮಾರ್ಕೆಟ್‌ಪ್ಲೇಸ್ ಹೇಗೆ ಕೆಲಸ ಮಾಡುತ್ತದೆ, ರದ್ದುಮಾಡಿದಾಗ ಏನು ವಾಪಸ್ ಸಿಗುತ್ತದೆ, ಮತ್ತು ನಾವು ಕ್ರಮವನ್ನು ಹೇಗೆ ನಿರ್ಧರಿಸುತ್ತೇವೆ.',
    versionLine: 'ಆವೃತ್ತಿ {version}, {date} ರಿಂದ ಜಾರಿಯಲ್ಲಿದೆ',
    versionLineReview: 'ಆವೃತ್ತಿ {version}, {date} ರಿಂದ ಜಾರಿಯಲ್ಲಿದೆ · ಕಾನೂನು ಪರಿಶೀಲನೆಯಲ್ಲಿದೆ',
    questionsTitle: 'ಪ್ರಶ್ನೆಗಳು ಮತ್ತು ದೂರುಗಳು',
    officerLine:
      '{name}, {designation}, {entity}, {address} · <mail>{email}</mail>. <link>ನಾವು ದೂರುಗಳನ್ನು ಹೇಗೆ ನಿರ್ವಹಿಸುತ್ತೇವೆ</link> ನೋಡಿ.',
    englishNoteList:
      'ನಮ್ಮ ನೀತಿಗಳನ್ನು ಇಂಗ್ಲಿಷ್‌ನಲ್ಲಿ ಪ್ರಕಟಿಸಲಾಗಿದೆ. ಇಂಗ್ಲಿಷ್ ಪಠ್ಯವೇ ಅನ್ವಯವಾಗುತ್ತದೆ.',
    policy: 'ನೀತಿ',
    thisPolicy: 'ಈ ನೀತಿ',
    version: 'ಆವೃತ್ತಿ',
    inForce: 'ಜಾರಿಯಾದ ದಿನಾಂಕ',
    underReview: 'ಕಾನೂನು ಪರಿಶೀಲನೆಯಲ್ಲಿದೆ: {brand} ಆರಂಭವಾಗುವ ಮೊದಲು ಪದಗಳು ಬದಲಾಗಬಹುದು.',
    sections: 'ವಿಭಾಗಗಳು',
    allPolicies: 'ಎಲ್ಲಾ ನೀತಿಗಳು',
    selfAuditLine:
      'ನಾವು ಪ್ರತಿ ವರ್ಷ ನಮ್ಮ ಪುಟಗಳಲ್ಲಿ ಡಾರ್ಕ್ ಪ್ಯಾಟರ್ನ್‌ಗಳನ್ನು ಪರಿಶೀಲಿಸುತ್ತೇವೆ: <link>ನಮ್ಮ ಸ್ವಯಂ-ಲೆಕ್ಕಪರಿಶೋಧನೆ</link>.',
    grievanceOfficer: 'ದೂರು ಅಧಿಕಾರಿ',
    englishNote: 'ಈ ನೀತಿಯನ್ನು ಇಂಗ್ಲಿಷ್‌ನಲ್ಲಿ ಪ್ರಕಟಿಸಲಾಗಿದೆ. ಇಂಗ್ಲಿಷ್ ಪಠ್ಯವೇ ಅನ್ವಯವಾಗುತ್ತದೆ.',
  },
});
