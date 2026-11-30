// Asking for service and the steps on a request (components/account/service-request-*.tsx).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const careRequestForms = defineCatalogue('careRequestForms', {
  en: {
    letContractor: 'Let the contractor book a time with me',
    revisitByContractor:
      'The contractor will book a time for the revisit with you, within the time shown once you send this.',
    revisitLegend: 'When should they come? (optional, times in IST)',
    askTitle: 'Ask for service',
    underWay: 'A request is under way for this warranty. <link>Follow it here</link>.',
    noLonger: 'This warranty no longer applies, so service cannot be asked for from it.',
    photosRequired: 'Photos of what is wrong (1 to {max})',
    photosOptional: 'Photos of what is wrong (optional, up to {max})',
    whatIsWrong: 'What is wrong?',
    whatPlaceholder: 'What you see, where, and since when',
    sendThenBook: 'Send, then book',
    sendClaim: 'Send the claim',
    listLabel: 'Service requests',
    asked: 'asked {date}',
    visitAt: 'visit {when}',
    contractorBooksTitle: 'The contractor books the revisit',
    contractorBooksText:
      'No free times show on their calendar yet, so they or our team book one with you.',
    contractorBooksTextBy:
      'No free times show on their calendar yet, so they or our team book one with you by {when}.',
    revisitTitle: 'Choose a time for the revisit',
    revisitText: 'The contractor comes back to put it right, at no cost to you. Times are in IST.',
    bookRevisit: 'Book the revisit',
    confirmTitle: 'Is it fixed?',
    confirmText:
      'The contractor says the work is done; their photos are below. If you say nothing, we take it as fixed after 7 days.',
    itsFixed: 'It’s fixed',
    notFixedLabel: 'Not fixed? Tell us what is still wrong',
    notFixed: 'Not fixed',
    withdraw: 'Withdraw the request',
    noJobTitle: 'No job to book online here yet',
    noJobText:
      'We have no fixed-price job for this in {city} yet. Write to us from Help and we will find a professional.',
    bookRepairTitle: 'Book the repair',
    bookRepairText:
      'Choose the job, at a fixed price in {city}. It is booked at the site of this warranty and paid like any quick job: into a hold, released when you approve the work.',
    jobsLabel: 'Jobs',
    offerLine: '<b>{name}</b> · {price} · takes {duration}',
    howMuch: 'How much ({unit})',
    chooseJob: 'Choose this job',
    noTimesTitle: 'No free times yet',
    chooseTime: 'Choose a time',
    noTimesText:
      'No professional who serves this site is free in the next two weeks. Try again later, or write to us from Help.',
    takes: 'The job takes about {duration}. Times are in IST.',
    noteLabel: 'A note for the professional (optional)',
    notePlaceholder: 'Gate code, parking',
    payNote:
      'You pay the full price now into a hold. It goes to the professional only when you approve the work.',
    bookAndPay: 'Book and pay',
  },
  hi: {
    letContractor: 'कॉन्ट्रैक्टर को मेरे साथ समय तय करने दें',
    revisitByContractor:
      'इसे भेजने के बाद दिखाए गए समय के भीतर कॉन्ट्रैक्टर आपके साथ दोबारा आने का समय तय करेंगे।',
    revisitLegend: 'वे कब आएँ? (वैकल्पिक, समय IST में)',
    askTitle: 'सेवा माँगें',
    underWay: 'इस वारंटी पर एक अनुरोध चल रहा है। <link>इसे यहाँ देखें</link>।',
    noLonger: 'यह वारंटी अब लागू नहीं है, इसलिए इससे सेवा नहीं माँगी जा सकती।',
    photosRequired: 'क्या गड़बड़ है उसकी तस्वीरें (1 से {max})',
    photosOptional: 'क्या गड़बड़ है उसकी तस्वीरें (वैकल्पिक, {max} तक)',
    whatIsWrong: 'क्या गड़बड़ है?',
    whatPlaceholder: 'आपको क्या दिख रहा है, कहाँ, और कब से',
    sendThenBook: 'भेजें, फिर बुक करें',
    sendClaim: 'क्लेम भेजें',
    listLabel: 'सेवा अनुरोध',
    asked: '{date} को माँगा',
    visitAt: 'विज़िट {when}',
    contractorBooksTitle: 'कॉन्ट्रैक्टर दोबारा आने का समय तय करते हैं',
    contractorBooksText:
      'उनके कैलेंडर पर अभी कोई खाली समय नहीं दिख रहा, इसलिए वे या हमारी टीम आपके साथ समय तय करेंगे।',
    contractorBooksTextBy:
      'उनके कैलेंडर पर अभी कोई खाली समय नहीं दिख रहा, इसलिए वे या हमारी टीम {when} तक आपके साथ समय तय करेंगे।',
    revisitTitle: 'दोबारा आने का समय चुनें',
    revisitText:
      'कॉन्ट्रैक्टर इसे ठीक करने के लिए आपसे बिना कोई पैसा लिए दोबारा आते हैं। समय IST में है।',
    bookRevisit: 'दोबारा आने का समय बुक करें',
    confirmTitle: 'क्या यह ठीक हो गया?',
    confirmText:
      'कॉन्ट्रैक्टर कहते हैं कि काम हो गया है; उनकी तस्वीरें नीचे हैं। अगर आप कुछ नहीं कहते, तो 7 दिन बाद हम इसे ठीक हुआ मान लेते हैं।',
    itsFixed: 'ठीक हो गया',
    notFixedLabel: 'ठीक नहीं हुआ? बताएँ कि अब भी क्या गड़बड़ है',
    notFixed: 'ठीक नहीं हुआ',
    withdraw: 'अनुरोध वापस लें',
    noJobTitle: 'यहाँ अभी ऑनलाइन बुक करने के लिए कोई काम नहीं',
    noJobText:
      '{city} में अभी इसके लिए हमारे पास तय कीमत वाला कोई काम नहीं है। मदद से हमें लिखें, हम कोई प्रोफ़ेशनल ढूँढ देंगे।',
    bookRepairTitle: 'मरम्मत बुक करें',
    bookRepairText:
      '{city} में तय कीमत पर काम चुनें। यह इस वारंटी की साइट पर बुक होता है और किसी भी क्विक जॉब की तरह चुकाया जाता है: पैसा होल्ड में रहता है, और आपके काम मंज़ूर करने पर जारी होता है।',
    jobsLabel: 'काम',
    offerLine: '<b>{name}</b> · {price} · {duration} लगते हैं',
    howMuch: 'कितना ({unit})',
    chooseJob: 'यह काम चुनें',
    noTimesTitle: 'अभी कोई खाली समय नहीं',
    chooseTime: 'समय चुनें',
    noTimesText:
      'इस साइट पर सेवा देने वाला कोई प्रोफ़ेशनल अगले दो हफ़्तों में खाली नहीं है। बाद में फिर कोशिश करें, या मदद से हमें लिखें।',
    takes: 'काम में लगभग {duration} लगते हैं। समय IST में है।',
    noteLabel: 'प्रोफ़ेशनल के लिए एक नोट (वैकल्पिक)',
    notePlaceholder: 'गेट कोड, पार्किंग',
    payNote:
      'आप अभी पूरी कीमत होल्ड में चुकाते हैं। यह प्रोफ़ेशनल को तभी जाती है जब आप काम मंज़ूर करते हैं।',
    bookAndPay: 'बुक करें और चुकाएँ',
  },
  kn: {
    letContractor: 'ಗುತ್ತಿಗೆದಾರರು ನನ್ನೊಂದಿಗೆ ಸಮಯ ನಿಗದಿಪಡಿಸಲಿ',
    revisitByContractor:
      'ನೀವು ಇದನ್ನು ಕಳುಹಿಸಿದ ನಂತರ ತೋರಿಸುವ ಸಮಯದೊಳಗೆ ಗುತ್ತಿಗೆದಾರರು ಮರುಭೇಟಿಗೆ ನಿಮ್ಮೊಂದಿಗೆ ಸಮಯ ನಿಗದಿಪಡಿಸುತ್ತಾರೆ.',
    revisitLegend: 'ಅವರು ಯಾವಾಗ ಬರಬೇಕು? (ಐಚ್ಛಿಕ, ಸಮಯಗಳು IST ಯಲ್ಲಿ)',
    askTitle: 'ಸೇವೆ ಕೇಳಿ',
    underWay: 'ಈ ವಾರಂಟಿಗೆ ಒಂದು ವಿನಂತಿ ನಡೆಯುತ್ತಿದೆ. <link>ಅದನ್ನು ಇಲ್ಲಿ ನೋಡಿ</link>.',
    noLonger: 'ಈ ವಾರಂಟಿ ಇನ್ನು ಅನ್ವಯಿಸುವುದಿಲ್ಲ, ಆದ್ದರಿಂದ ಇದರಿಂದ ಸೇವೆ ಕೇಳಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    photosRequired: 'ಏನು ತಪ್ಪಾಗಿದೆ ಎಂಬುದರ ಫೋಟೋಗಳು (1 ರಿಂದ {max})',
    photosOptional: 'ಏನು ತಪ್ಪಾಗಿದೆ ಎಂಬುದರ ಫೋಟೋಗಳು (ಐಚ್ಛಿಕ, {max} ವರೆಗೆ)',
    whatIsWrong: 'ಏನು ತಪ್ಪಾಗಿದೆ?',
    whatPlaceholder: 'ನಿಮಗೆ ಏನು ಕಾಣುತ್ತಿದೆ, ಎಲ್ಲಿ, ಮತ್ತು ಯಾವಾಗಿನಿಂದ',
    sendThenBook: 'ಕಳುಹಿಸಿ, ನಂತರ ಬುಕ್ ಮಾಡಿ',
    sendClaim: 'ಕ್ಲೈಮ್ ಕಳುಹಿಸಿ',
    listLabel: 'ಸೇವಾ ವಿನಂತಿಗಳು',
    asked: '{date} ರಂದು ಕೇಳಲಾಗಿದೆ',
    visitAt: 'ಭೇಟಿ {when}',
    contractorBooksTitle: 'ಗುತ್ತಿಗೆದಾರರು ಮರುಭೇಟಿಯನ್ನು ಬುಕ್ ಮಾಡುತ್ತಾರೆ',
    contractorBooksText:
      'ಅವರ ಕ್ಯಾಲೆಂಡರ್‌ನಲ್ಲಿ ಇನ್ನೂ ಖಾಲಿ ಸಮಯ ಕಾಣುತ್ತಿಲ್ಲ, ಆದ್ದರಿಂದ ಅವರು ಅಥವಾ ನಮ್ಮ ತಂಡ ನಿಮ್ಮೊಂದಿಗೆ ಸಮಯ ನಿಗದಿಪಡಿಸುತ್ತದೆ.',
    contractorBooksTextBy:
      'ಅವರ ಕ್ಯಾಲೆಂಡರ್‌ನಲ್ಲಿ ಇನ್ನೂ ಖಾಲಿ ಸಮಯ ಕಾಣುತ್ತಿಲ್ಲ, ಆದ್ದರಿಂದ ಅವರು ಅಥವಾ ನಮ್ಮ ತಂಡ {when} ರೊಳಗೆ ನಿಮ್ಮೊಂದಿಗೆ ಸಮಯ ನಿಗದಿಪಡಿಸುತ್ತದೆ.',
    revisitTitle: 'ಮರುಭೇಟಿಗೆ ಸಮಯ ಆರಿಸಿ',
    revisitText:
      'ಗುತ್ತಿಗೆದಾರರು ಅದನ್ನು ಸರಿಪಡಿಸಲು ನಿಮಗೆ ಯಾವುದೇ ವೆಚ್ಚವಿಲ್ಲದೆ ಮತ್ತೆ ಬರುತ್ತಾರೆ. ಸಮಯಗಳು IST ಯಲ್ಲಿವೆ.',
    bookRevisit: 'ಮರುಭೇಟಿ ಬುಕ್ ಮಾಡಿ',
    confirmTitle: 'ಸರಿಯಾಗಿದೆಯೇ?',
    confirmText:
      'ಕೆಲಸ ಮುಗಿದಿದೆ ಎಂದು ಗುತ್ತಿಗೆದಾರರು ಹೇಳುತ್ತಾರೆ; ಅವರ ಫೋಟೋಗಳು ಕೆಳಗಿವೆ. ನೀವು ಏನೂ ಹೇಳದಿದ್ದರೆ, 7 ದಿನಗಳ ನಂತರ ಸರಿಯಾಗಿದೆ ಎಂದು ನಾವು ಪರಿಗಣಿಸುತ್ತೇವೆ.',
    itsFixed: 'ಸರಿಯಾಗಿದೆ',
    notFixedLabel: 'ಸರಿಯಾಗಿಲ್ಲವೇ? ಇನ್ನೂ ಏನು ತಪ್ಪಾಗಿದೆ ಎಂದು ತಿಳಿಸಿ',
    notFixed: 'ಸರಿಯಾಗಿಲ್ಲ',
    withdraw: 'ವಿನಂತಿಯನ್ನು ಹಿಂಪಡೆಯಿರಿ',
    noJobTitle: 'ಇಲ್ಲಿ ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಬುಕ್ ಮಾಡಲು ಇನ್ನೂ ಯಾವ ಕೆಲಸವೂ ಇಲ್ಲ',
    noJobText:
      '{city} ನಲ್ಲಿ ಇದಕ್ಕೆ ನಮ್ಮ ಬಳಿ ಇನ್ನೂ ನಿಗದಿತ ಬೆಲೆಯ ಕೆಲಸವಿಲ್ಲ. ಸಹಾಯದಿಂದ ನಮಗೆ ಬರೆಯಿರಿ, ನಾವು ಒಬ್ಬ ವೃತ್ತಿಪರರನ್ನು ಹುಡುಕುತ್ತೇವೆ.',
    bookRepairTitle: 'ದುರಸ್ತಿ ಬುಕ್ ಮಾಡಿ',
    bookRepairText:
      '{city} ನಲ್ಲಿ ನಿಗದಿತ ಬೆಲೆಯಲ್ಲಿ ಕೆಲಸ ಆರಿಸಿ. ಇದನ್ನು ಈ ವಾರಂಟಿಯ ಸೈಟ್‌ನಲ್ಲಿ ಬುಕ್ ಮಾಡಲಾಗುತ್ತದೆ ಮತ್ತು ಯಾವುದೇ ತ್ವರಿತ ಕೆಲಸದಂತೆ ಪಾವತಿಸಲಾಗುತ್ತದೆ: ಹಣ ತಡೆಹಿಡಿಯಲ್ಪಡುತ್ತದೆ, ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಬಿಡುಗಡೆಯಾಗುತ್ತದೆ.',
    jobsLabel: 'ಕೆಲಸಗಳು',
    offerLine: '<b>{name}</b> · {price} · {duration} ಬೇಕಾಗುತ್ತದೆ',
    howMuch: 'ಎಷ್ಟು ({unit})',
    chooseJob: 'ಈ ಕೆಲಸ ಆರಿಸಿ',
    noTimesTitle: 'ಇನ್ನೂ ಖಾಲಿ ಸಮಯವಿಲ್ಲ',
    chooseTime: 'ಸಮಯ ಆರಿಸಿ',
    noTimesText:
      'ಈ ಸೈಟ್‌ಗೆ ಸೇವೆ ನೀಡುವ ಯಾವ ವೃತ್ತಿಪರರೂ ಮುಂದಿನ ಎರಡು ವಾರಗಳಲ್ಲಿ ಖಾಲಿ ಇಲ್ಲ. ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ, ಅಥವಾ ಸಹಾಯದಿಂದ ನಮಗೆ ಬರೆಯಿರಿ.',
    takes: 'ಕೆಲಸಕ್ಕೆ ಸುಮಾರು {duration} ಬೇಕಾಗುತ್ತದೆ. ಸಮಯಗಳು IST ಯಲ್ಲಿವೆ.',
    noteLabel: 'ವೃತ್ತಿಪರರಿಗೆ ಒಂದು ಟಿಪ್ಪಣಿ (ಐಚ್ಛಿಕ)',
    notePlaceholder: 'ಗೇಟ್ ಕೋಡ್, ಪಾರ್ಕಿಂಗ್',
    payNote:
      'ನೀವು ಈಗ ಪೂರ್ಣ ಬೆಲೆಯನ್ನು ತಡೆಹಿಡಿಯುವಿಕೆಗೆ ಪಾವತಿಸುತ್ತೀರಿ. ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ ಅದು ವೃತ್ತಿಪರರಿಗೆ ಹೋಗುತ್ತದೆ.',
    bookAndPay: 'ಬುಕ್ ಮಾಡಿ ಮತ್ತು ಪಾವತಿಸಿ',
  },
});
