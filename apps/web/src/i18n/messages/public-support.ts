// Help and complaints (the public /support page): how to reach us, the Grievance Officer and the
// published timelines.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const publicSupport = defineCatalogue('publicSupport', {
  en: {
    title: 'Help and complaints',
    metaDescription:
      'How to reach {brand}, raise a request or a formal grievance, and how fast we answer.',
    eyebrow: 'Help',
    lede: 'Raise a request from your account and follow every reply in one place, or call or write to us.',
    raiseTitle: 'Raise a request',
    raiseText:
      'Questions, complaints, a problem with work or a payment, or a formal grievance: sign in and tell us what happened. Link the project, job or order it is about, and we can hold the payment while we look into it.',
    signIn: 'Sign in and get help',
    reachTitle: 'Call or write',
    phone: 'Phone',
    email: 'Email',
    grievanceTitle: 'Grievance Officer',
    ack: 'We acknowledge a grievance within {hours} hours; in practice, as soon as we receive it.',
    resolve: 'We resolve it within {days} days of receiving it.',
    otherRequests: 'Other requests get a first reply within a day.',
    takedownTitle: 'Orders and urgent complaints about content',
    takedownOrders:
      'A court, or a government agency under the IT Rules 2021, sends its order to the Grievance Officer at the email above. We remove or disable the content it names within 36 hours of receiving it.',
    takedownUrgent:
      'If content here shows you in an intimate image, exposes you, or impersonates you (morphed images included), write to the same email. We remove or disable it within 24 hours of receiving your complaint.',
    takedownInclude:
      'Name the content (its link, or the page and what it shows), the order’s or complaint’s reference, and where we should reply.',
    officer: '{name}, {designation}, {entity}',
    helplineTitle: 'National Consumer Helpline',
    helplineText:
      'You may also approach the National Consumer Helpline, run by the Government of India, at any time: if we have not resolved your complaint, or you are not satisfied with how we did.',
    helplinePhone: 'Call {phone} (toll-free)',
    helplineOnline: 'Register a complaint online',
    helplineCommission: 'File with a consumer commission (e-Daakhil)',
    officeTitle: 'Registered office',
    cin: 'CIN {cin}',
    gstin: 'GSTIN {gstin}',
    grievanceCard: 'For a formal complaint about us or a vendor',
    leadTitle: 'Or leave your number and we call you',
    leadLede: 'For new work: tell us the job, and our presales team calls back.',
  },
  hi: {
    title: 'सहायता और शिकायतें',
    metaDescription:
      '{brand} से कैसे संपर्क करें, अनुरोध या औपचारिक शिकायत कैसे दर्ज करें, और हम कितनी जल्दी जवाब देते हैं।',
    eyebrow: 'सहायता',
    lede: 'अपने खाते से अनुरोध दर्ज करें और हर जवाब एक ही जगह देखें, या हमें कॉल करें या लिखें।',
    raiseTitle: 'अनुरोध दर्ज करें',
    raiseText:
      'सवाल, शिकायतें, काम या भुगतान में कोई समस्या, या औपचारिक शिकायत: साइन इन करें और बताइए क्या हुआ। जिस प्रोजेक्ट, काम या ऑर्डर के बारे में है उसे जोड़ें, और जाँच के दौरान हम भुगतान रोक सकते हैं।',
    signIn: 'साइन इन करें और सहायता पाएँ',
    reachTitle: 'कॉल करें या लिखें',
    phone: 'फ़ोन',
    email: 'ईमेल',
    grievanceTitle: 'शिकायत अधिकारी',
    ack: 'हम {hours} घंटे के अंदर शिकायत की पावती देते हैं; असल में, मिलते ही।',
    resolve: 'हम इसे मिलने के {days} दिनों के अंदर सुलझाते हैं।',
    otherRequests: 'दूसरे अनुरोधों का पहला जवाब एक दिन के अंदर मिलता है।',
    takedownTitle: 'सामग्री के बारे में आदेश और तत्काल शिकायतें',
    takedownOrders:
      'कोई अदालत, या आईटी नियम 2021 के तहत कोई सरकारी एजेंसी, अपना आदेश ऊपर दिए ईमेल पर शिकायत अधिकारी को भेजे। आदेश में बताई गई सामग्री हम उसे मिलने के 36 घंटे के अंदर हटा देते हैं या उस तक पहुँच बंद कर देते हैं।',
    takedownUrgent:
      'अगर यहाँ की कोई सामग्री आपको किसी अंतरंग तस्वीर में दिखाती है, आपको उजागर करती है, या आपका रूप धरती है (बदली हुई तस्वीरें भी), तो उसी ईमेल पर लिखें। आपकी शिकायत मिलने के 24 घंटे के अंदर हम उसे हटा देते हैं या उस तक पहुँच बंद कर देते हैं।',
    takedownInclude:
      'सामग्री बताएँ (उसका लिंक, या पेज और उसमें क्या दिखता है), आदेश या शिकायत का संदर्भ, और हम कहाँ जवाब दें।',
    officer: '{name}, {designation}, {entity}',
    helplineTitle: 'राष्ट्रीय उपभोक्ता हेल्पलाइन',
    helplineText:
      'आप कभी भी भारत सरकार द्वारा चलाई जाने वाली राष्ट्रीय उपभोक्ता हेल्पलाइन से भी संपर्क कर सकते हैं: अगर हमने आपकी शिकायत नहीं सुलझाई है, या आप हमारे समाधान से संतुष्ट नहीं हैं।',
    helplinePhone: '{phone} पर कॉल करें (टोल-फ़्री)',
    helplineOnline: 'ऑनलाइन शिकायत दर्ज करें',
    helplineCommission: 'उपभोक्ता आयोग में शिकायत दायर करें (ई-दाखिल)',
    officeTitle: 'पंजीकृत कार्यालय',
    cin: 'CIN {cin}',
    gstin: 'GSTIN {gstin}',
    grievanceCard: 'हमारे या किसी वेंडर के बारे में औपचारिक शिकायत के लिए',
    leadTitle: 'या अपना नंबर छोड़ें, हम आपको कॉल करेंगे',
    leadLede: 'नए काम के लिए: हमें काम बताइए, हमारी प्रीसेल्स टीम वापस कॉल करेगी।',
  },
  kn: {
    title: 'ಸಹಾಯ ಮತ್ತು ದೂರುಗಳು',
    metaDescription:
      '{brand} ಅನ್ನು ಹೇಗೆ ಸಂಪರ್ಕಿಸುವುದು, ವಿನಂತಿ ಅಥವಾ ಔಪಚಾರಿಕ ದೂರು ಹೇಗೆ ಸಲ್ಲಿಸುವುದು, ಮತ್ತು ನಾವು ಎಷ್ಟು ಬೇಗ ಉತ್ತರಿಸುತ್ತೇವೆ.',
    eyebrow: 'ಸಹಾಯ',
    lede: 'ನಿಮ್ಮ ಖಾತೆಯಿಂದ ವಿನಂತಿ ಸಲ್ಲಿಸಿ ಮತ್ತು ಪ್ರತಿ ಉತ್ತರವನ್ನು ಒಂದೇ ಕಡೆ ನೋಡಿ, ಅಥವಾ ನಮಗೆ ಕರೆ ಮಾಡಿ ಅಥವಾ ಬರೆಯಿರಿ.',
    raiseTitle: 'ವಿನಂತಿ ಸಲ್ಲಿಸಿ',
    raiseText:
      'ಪ್ರಶ್ನೆಗಳು, ದೂರುಗಳು, ಕೆಲಸ ಅಥವಾ ಪಾವತಿಯಲ್ಲಿ ಸಮಸ್ಯೆ, ಅಥವಾ ಔಪಚಾರಿಕ ದೂರು: ಸೈನ್ ಇನ್ ಮಾಡಿ ಏನಾಯಿತು ಎಂದು ತಿಳಿಸಿ. ಅದು ಸಂಬಂಧಿಸಿದ ಪ್ರಾಜೆಕ್ಟ್, ಕೆಲಸ ಅಥವಾ ಆರ್ಡರ್ ಅನ್ನು ಜೋಡಿಸಿ, ನಾವು ಪರಿಶೀಲಿಸುವಾಗ ಪಾವತಿಯನ್ನು ತಡೆಹಿಡಿಯಬಹುದು.',
    signIn: 'ಸೈನ್ ಇನ್ ಮಾಡಿ ಸಹಾಯ ಪಡೆಯಿರಿ',
    reachTitle: 'ಕರೆ ಮಾಡಿ ಅಥವಾ ಬರೆಯಿರಿ',
    phone: 'ಫೋನ್',
    email: 'ಇಮೇಲ್',
    grievanceTitle: 'ದೂರು ಅಧಿಕಾರಿ',
    ack: 'ನಾವು {hours} ಗಂಟೆಗಳೊಳಗೆ ದೂರನ್ನು ಸ್ವೀಕರಿಸಿದ್ದೇವೆ ಎಂದು ತಿಳಿಸುತ್ತೇವೆ; ವಾಸ್ತವದಲ್ಲಿ, ಸಿಕ್ಕ ತಕ್ಷಣ.',
    resolve: 'ಸ್ವೀಕರಿಸಿದ {days} ದಿನಗಳೊಳಗೆ ನಾವು ಅದನ್ನು ಬಗೆಹರಿಸುತ್ತೇವೆ.',
    otherRequests: 'ಇತರ ವಿನಂತಿಗಳಿಗೆ ಒಂದು ದಿನದೊಳಗೆ ಮೊದಲ ಉತ್ತರ ಸಿಗುತ್ತದೆ.',
    takedownTitle: 'ವಿಷಯದ ಬಗ್ಗೆ ಆದೇಶಗಳು ಮತ್ತು ತುರ್ತು ದೂರುಗಳು',
    takedownOrders:
      'ನ್ಯಾಯಾಲಯ, ಅಥವಾ ಐಟಿ ನಿಯಮಗಳು 2021ರ ಅಡಿಯಲ್ಲಿ ಸರ್ಕಾರಿ ಸಂಸ್ಥೆ, ತನ್ನ ಆದೇಶವನ್ನು ಮೇಲಿನ ಇಮೇಲ್‌ಗೆ ದೂರು ಅಧಿಕಾರಿಗೆ ಕಳುಹಿಸುತ್ತದೆ. ಆದೇಶದಲ್ಲಿ ಹೆಸರಿಸಿದ ವಿಷಯವನ್ನು ಅದು ತಲುಪಿದ 36 ಗಂಟೆಗಳೊಳಗೆ ನಾವು ತೆಗೆದುಹಾಕುತ್ತೇವೆ ಅಥವಾ ಅದರ ಪ್ರವೇಶವನ್ನು ನಿಲ್ಲಿಸುತ್ತೇವೆ.',
    takedownUrgent:
      'ಇಲ್ಲಿನ ವಿಷಯವು ನಿಮ್ಮನ್ನು ಖಾಸಗಿ ಚಿತ್ರದಲ್ಲಿ ತೋರಿಸಿದರೆ, ನಿಮ್ಮನ್ನು ಬಯಲುಮಾಡಿದರೆ ಅಥವಾ ನಿಮ್ಮಂತೆ ನಟಿಸಿದರೆ (ಬದಲಾಯಿಸಿದ ಚಿತ್ರಗಳೂ ಸೇರಿ), ಅದೇ ಇಮೇಲ್‌ಗೆ ಬರೆಯಿರಿ. ನಿಮ್ಮ ದೂರು ತಲುಪಿದ 24 ಗಂಟೆಗಳೊಳಗೆ ನಾವು ಅದನ್ನು ತೆಗೆದುಹಾಕುತ್ತೇವೆ ಅಥವಾ ಅದರ ಪ್ರವೇಶವನ್ನು ನಿಲ್ಲಿಸುತ್ತೇವೆ.',
    takedownInclude:
      'ವಿಷಯವನ್ನು ತಿಳಿಸಿ (ಅದರ ಲಿಂಕ್, ಅಥವಾ ಪುಟ ಮತ್ತು ಅದರಲ್ಲಿ ಏನು ಕಾಣುತ್ತದೆ), ಆದೇಶ ಅಥವಾ ದೂರಿನ ಉಲ್ಲೇಖ, ಮತ್ತು ನಾವು ಎಲ್ಲಿ ಉತ್ತರಿಸಬೇಕು.',
    officer: '{name}, {designation}, {entity}',
    helplineTitle: 'ರಾಷ್ಟ್ರೀಯ ಗ್ರಾಹಕ ಸಹಾಯವಾಣಿ',
    helplineText:
      'ನೀವು ಯಾವಾಗ ಬೇಕಾದರೂ ಭಾರತ ಸರ್ಕಾರ ನಡೆಸುವ ರಾಷ್ಟ್ರೀಯ ಗ್ರಾಹಕ ಸಹಾಯವಾಣಿಯನ್ನೂ ಸಂಪರ್ಕಿಸಬಹುದು: ನಾವು ನಿಮ್ಮ ದೂರನ್ನು ಬಗೆಹರಿಸದಿದ್ದರೆ, ಅಥವಾ ನಮ್ಮ ಪರಿಹಾರದಿಂದ ನಿಮಗೆ ತೃಪ್ತಿ ಇಲ್ಲದಿದ್ದರೆ.',
    helplinePhone: '{phone} ಗೆ ಕರೆ ಮಾಡಿ (ಉಚಿತ)',
    helplineOnline: 'ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ದೂರು ದಾಖಲಿಸಿ',
    helplineCommission: 'ಗ್ರಾಹಕ ಆಯೋಗಕ್ಕೆ ದೂರು ಸಲ್ಲಿಸಿ (ಇ-ದಾಖಿಲ್)',
    officeTitle: 'ನೋಂದಾಯಿತ ಕಚೇರಿ',
    cin: 'CIN {cin}',
    gstin: 'GSTIN {gstin}',
    grievanceCard: 'ನಮ್ಮ ಅಥವಾ ವೆಂಡರ್ ಬಗ್ಗೆ ಔಪಚಾರಿಕ ದೂರಿಗಾಗಿ',
    leadTitle: 'ಅಥವಾ ನಿಮ್ಮ ನಂಬರ್ ಬಿಡಿ, ನಾವು ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತೇವೆ',
    leadLede: 'ಹೊಸ ಕೆಲಸಕ್ಕಾಗಿ: ಕೆಲಸವನ್ನು ನಮಗೆ ತಿಳಿಸಿ, ನಮ್ಮ ಪ್ರೀಸೇಲ್ಸ್ ತಂಡ ಮರಳಿ ಕರೆ ಮಾಡುತ್ತದೆ.',
  },
});
