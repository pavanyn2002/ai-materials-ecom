// About us (/about, TF-UI-10): who we are, what we hold to, how a project goes, and the company's
// legal identity. Every number on it is counted when the page renders; none is a claim.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const publicAbout = defineCatalogue('publicAbout', {
  en: {
    title: 'About {brand}',
    metaDescription:
      'Who {brand} is, what we hold to, and how we run home and building projects with the money held until you approve the work.',
    eyebrow: 'About us',
    heading: 'Home and building work, run the way it should be',
    lede: '{brand} is a brand of {entity}. We inspect the site, line up background-checked vendors to quote the same work, and hold your money with our payment partner until you approve each milestone.',
    factsLabel: 'In numbers',
    factCities: '{count, plural, one {# city} other {# cities}} where we take work',
    factServices: '{count, plural, one {# service} other {# services}} we offer',
    factHeld: 'Every milestone held until you approve it',
    valuesEyebrow: 'What we hold to',
    valuesTitle: 'Four promises behind every project',
    value1Title: 'Prices you can read',
    value1Body:
      'Every quote is priced line by line, on the same work items, so you compare like with like.',
    value2Title: 'Money that waits for the work',
    value2Body:
      'Each milestone is paid into a hold, never straight to the vendor, and released when you approve it.',
    value3Title: 'Checked people',
    value3Body: 'Every vendor’s identity and business are checked before they can quote.',
    value4Title: 'Someone accountable',
    value4Body:
      'Our field team inspects the site, and a named Grievance Officer answers to published timelines.',
    howEyebrow: 'How a project goes',
    howTitle: 'From the first call to the handover',
    step1Title: 'A call and a site visit',
    step1Body:
      'Our team calls you, then inspects the site and writes down what the work really is.',
    step2Title: 'Quotes, side by side',
    step2Body: 'Two or three checked vendors price the same work items; you choose and sign once.',
    step3Title: 'A milestone at a time',
    step3Body:
      'You pay each milestone into a hold as the work reaches it, and approve it when it is done.',
    step4Title: 'Handover',
    step4Body: 'The last share waits for your handover sign-off, and your review is published.',
    companyTitle: 'The company',
    companyText: '{brand} is run by {entity}, registered at {address}.',
    cin: 'CIN {cin}',
    gstin: 'GSTIN {gstin}',
    ctaTitle: 'Tell us about your project',
    ctaText: 'Leave your number and we call you, or write to us with a question.',
    startProject: 'Start a project',
    contactUs: 'Contact us',
  },
  hi: {
    title: '{brand} के बारे में',
    metaDescription:
      '{brand} कौन है, हम किन बातों पर टिके हैं, और हम घर और इमारत के प्रोजेक्ट कैसे चलाते हैं, जहाँ पैसा आपकी मंज़ूरी तक रोका रहता है।',
    eyebrow: 'हमारे बारे में',
    heading: 'घर और इमारत का काम, जैसा होना चाहिए वैसा',
    lede: '{brand}, {entity} का एक ब्रांड है। हम साइट की जाँच करते हैं, बैकग्राउंड-जाँचे वेंडरों से उसी काम का कोटेशन लेते हैं, और हर चरण की आपकी मंज़ूरी तक आपका पैसा अपने पेमेंट पार्टनर के पास रोके रखते हैं।',
    factsLabel: 'आँकड़ों में',
    factCities: '{count, plural, one {# शहर} other {# शहर}} जहाँ हम काम लेते हैं',
    factServices: '{count, plural, one {# सेवा} other {# सेवाएँ}} जो हम देते हैं',
    factHeld: 'हर चरण आपकी मंज़ूरी तक रोका जाता है',
    valuesEyebrow: 'हम किन बातों पर टिके हैं',
    valuesTitle: 'हर प्रोजेक्ट के पीछे चार वादे',
    value1Title: 'पढ़ी जा सकने वाली कीमतें',
    value1Body:
      'हर कोटेशन उन्हीं काम की मदों पर लाइन-दर-लाइन होता है, ताकि आप बराबर चीज़ों की तुलना करें।',
    value2Title: 'पैसा जो काम का इंतज़ार करता है',
    value2Body:
      'हर चरण का पैसा होल्ड में जाता है, सीधे वेंडर को कभी नहीं, और आपकी मंज़ूरी पर जारी होता है।',
    value3Title: 'जाँचे-परखे लोग',
    value3Body: 'कोटेशन देने से पहले हर वेंडर की पहचान और कारोबार की जाँच होती है।',
    value4Title: 'कोई जवाबदेह',
    value4Body:
      'हमारी फ़ील्ड टीम साइट की जाँच करती है, और एक नामित शिकायत अधिकारी तय समय-सीमा में जवाब देता है।',
    howEyebrow: 'प्रोजेक्ट कैसे चलता है',
    howTitle: 'पहली कॉल से हैंडओवर तक',
    step1Title: 'एक कॉल और साइट विज़िट',
    step1Body: 'हमारी टीम आपको कॉल करती है, फिर साइट की जाँच करके लिखती है कि असल में काम क्या है।',
    step2Title: 'आमने-सामने कोटेशन',
    step2Body:
      'दो या तीन जाँचे-परखे वेंडर उन्हीं काम की मदों का दाम देते हैं; आप चुनते हैं और एक बार साइन करते हैं।',
    step3Title: 'एक बार में एक चरण',
    step3Body:
      'काम जैसे-जैसे आगे बढ़ता है, आप हर चरण का पैसा होल्ड में डालते हैं, और पूरा होने पर उसे मंज़ूर करते हैं।',
    step4Title: 'हैंडओवर',
    step4Body:
      'आखिरी हिस्सा आपके हैंडओवर साइन-ऑफ़ तक रुका रहता है, और आपकी समीक्षा प्रकाशित होती है।',
    companyTitle: 'कंपनी',
    companyText: '{brand} को {entity} चलाती है, जिसका पंजीकृत पता {address} है।',
    cin: 'CIN {cin}',
    gstin: 'GSTIN {gstin}',
    ctaTitle: 'हमें अपने प्रोजेक्ट के बारे में बताइए',
    ctaText: 'अपना नंबर छोड़ें और हम कॉल करेंगे, या कोई सवाल हो तो हमें लिखें।',
    startProject: 'प्रोजेक्ट शुरू करें',
    contactUs: 'हमसे संपर्क करें',
  },
  kn: {
    title: '{brand} ಬಗ್ಗೆ',
    metaDescription:
      '{brand} ಯಾರು, ನಾವು ಯಾವುದಕ್ಕೆ ಬದ್ಧರು, ಮತ್ತು ನೀವು ಅನುಮೋದಿಸುವವರೆಗೆ ಹಣ ತಡೆಹಿಡಿದು ಮನೆ ಮತ್ತು ಕಟ್ಟಡ ಪ್ರಾಜೆಕ್ಟ್‌ಗಳನ್ನು ಹೇಗೆ ನಡೆಸುತ್ತೇವೆ.',
    eyebrow: 'ನಮ್ಮ ಬಗ್ಗೆ',
    heading: 'ಮನೆ ಮತ್ತು ಕಟ್ಟಡ ಕೆಲಸ, ಇರಬೇಕಾದ ರೀತಿಯಲ್ಲಿ',
    lede: '{brand}, {entity} ನ ಒಂದು ಬ್ರ್ಯಾಂಡ್. ನಾವು ಸೈಟ್ ಪರಿಶೀಲಿಸಿ, ಹಿನ್ನೆಲೆ ಪರಿಶೀಲಿಸಿದ ವೆಂಡರ್‌ಗಳಿಂದ ಅದೇ ಕೆಲಸಕ್ಕೆ ಕೊಟೇಶನ್ ಪಡೆಯುತ್ತೇವೆ, ಮತ್ತು ನೀವು ಪ್ರತಿ ಹಂತ ಅನುಮೋದಿಸುವವರೆಗೆ ನಿಮ್ಮ ಹಣವನ್ನು ನಮ್ಮ ಪೇಮೆಂಟ್ ಪಾರ್ಟ್‌ನರ್ ಬಳಿ ತಡೆಹಿಡಿಯುತ್ತೇವೆ.',
    factsLabel: 'ಸಂಖ್ಯೆಗಳಲ್ಲಿ',
    factCities: '{count, plural, one {# ನಗರ} other {# ನಗರಗಳು}} ನಾವು ಕೆಲಸ ಕೈಗೊಳ್ಳುವಲ್ಲಿ',
    factServices: '{count, plural, one {# ಸೇವೆ} other {# ಸೇವೆಗಳು}} ನಾವು ನೀಡುವವು',
    factHeld: 'ನೀವು ಅನುಮೋದಿಸುವವರೆಗೆ ಪ್ರತಿ ಹಂತ ತಡೆಹಿಡಿಯಲಾಗುತ್ತದೆ',
    valuesEyebrow: 'ನಾವು ಯಾವುದಕ್ಕೆ ಬದ್ಧರು',
    valuesTitle: 'ಪ್ರತಿ ಪ್ರಾಜೆಕ್ಟ್‌ನ ಹಿಂದಿರುವ ನಾಲ್ಕು ಭರವಸೆಗಳು',
    value1Title: 'ಓದಬಹುದಾದ ಬೆಲೆಗಳು',
    value1Body:
      'ಪ್ರತಿ ಕೊಟೇಶನ್ ಅದೇ ಕೆಲಸದ ಐಟಂಗಳ ಮೇಲೆ ಸಾಲು ಸಾಲಾಗಿ ಇರುತ್ತದೆ, ಹಾಗಾಗಿ ನೀವು ಸಮಾನವಾದವನ್ನು ಹೋಲಿಸುತ್ತೀರಿ.',
    value2Title: 'ಕೆಲಸಕ್ಕಾಗಿ ಕಾಯುವ ಹಣ',
    value2Body:
      'ಪ್ರತಿ ಹಂತದ ಹಣ ಹೋಲ್ಡ್‌ಗೆ ಹೋಗುತ್ತದೆ, ನೇರವಾಗಿ ವೆಂಡರ್‌ಗೆ ಎಂದಿಗೂ ಅಲ್ಲ, ಮತ್ತು ನೀವು ಅನುಮೋದಿಸಿದಾಗ ಬಿಡುಗಡೆಯಾಗುತ್ತದೆ.',
    value3Title: 'ಪರಿಶೀಲಿಸಿದ ಜನರು',
    value3Body: 'ಕೊಟೇಶನ್ ನೀಡುವ ಮೊದಲು ಪ್ರತಿ ವೆಂಡರ್‌ನ ಗುರುತು ಮತ್ತು ವ್ಯವಹಾರವನ್ನು ಪರಿಶೀಲಿಸಲಾಗುತ್ತದೆ.',
    value4Title: 'ಹೊಣೆಗಾರರು ಒಬ್ಬರು',
    value4Body:
      'ನಮ್ಮ ಫೀಲ್ಡ್ ತಂಡ ಸೈಟ್ ಪರಿಶೀಲಿಸುತ್ತದೆ, ಮತ್ತು ಹೆಸರಿಸಿದ ಕುಂದುಕೊರತೆ ಅಧಿಕಾರಿ ಪ್ರಕಟಿತ ಸಮಯಮಿತಿಯೊಳಗೆ ಉತ್ತರಿಸುತ್ತಾರೆ.',
    howEyebrow: 'ಪ್ರಾಜೆಕ್ಟ್ ಹೇಗೆ ನಡೆಯುತ್ತದೆ',
    howTitle: 'ಮೊದಲ ಕರೆಯಿಂದ ಹಸ್ತಾಂತರದವರೆಗೆ',
    step1Title: 'ಒಂದು ಕರೆ ಮತ್ತು ಸೈಟ್ ಭೇಟಿ',
    step1Body:
      'ನಮ್ಮ ತಂಡ ನಿಮಗೆ ಕರೆ ಮಾಡಿ, ನಂತರ ಸೈಟ್ ಪರಿಶೀಲಿಸಿ ನಿಜವಾಗಿ ಕೆಲಸ ಏನು ಎಂದು ಬರೆದುಕೊಳ್ಳುತ್ತದೆ.',
    step2Title: 'ಅಕ್ಕಪಕ್ಕ ಕೊಟೇಶನ್‌ಗಳು',
    step2Body:
      'ಎರಡು ಅಥವಾ ಮೂರು ಪರಿಶೀಲಿಸಿದ ವೆಂಡರ್‌ಗಳು ಅದೇ ಕೆಲಸದ ಐಟಂಗಳಿಗೆ ಬೆಲೆ ನೀಡುತ್ತಾರೆ; ನೀವು ಆಯ್ಕೆ ಮಾಡಿ ಒಮ್ಮೆ ಸಹಿ ಮಾಡುತ್ತೀರಿ.',
    step3Title: 'ಒಂದು ಬಾರಿಗೆ ಒಂದು ಹಂತ',
    step3Body: 'ಕೆಲಸ ತಲುಪಿದಂತೆ ಪ್ರತಿ ಹಂತದ ಹಣವನ್ನು ಹೋಲ್ಡ್‌ಗೆ ಪಾವತಿಸಿ, ಮುಗಿದಾಗ ಅನುಮೋದಿಸುತ್ತೀರಿ.',
    step4Title: 'ಹಸ್ತಾಂತರ',
    step4Body: 'ಕೊನೆಯ ಪಾಲು ನಿಮ್ಮ ಹಸ್ತಾಂತರ ಸಹಿಗಾಗಿ ಕಾಯುತ್ತದೆ, ಮತ್ತು ನಿಮ್ಮ ವಿಮರ್ಶೆ ಪ್ರಕಟವಾಗುತ್ತದೆ.',
    companyTitle: 'ಕಂಪನಿ',
    companyText: '{brand} ಅನ್ನು {entity} ನಡೆಸುತ್ತದೆ, ನೋಂದಾಯಿತ ವಿಳಾಸ {address}.',
    cin: 'CIN {cin}',
    gstin: 'GSTIN {gstin}',
    ctaTitle: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಬಗ್ಗೆ ನಮಗೆ ತಿಳಿಸಿ',
    ctaText: 'ನಿಮ್ಮ ನಂಬರ್ ಬಿಡಿ, ನಾವು ಕರೆ ಮಾಡುತ್ತೇವೆ, ಅಥವಾ ಪ್ರಶ್ನೆಯಿದ್ದರೆ ನಮಗೆ ಬರೆಯಿರಿ.',
    startProject: 'ಪ್ರಾಜೆಕ್ಟ್ ಆರಂಭಿಸಿ',
    contactUs: 'ನಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸಿ',
  },
});
