// Paying for a project with a loan (account/projects/[id]/financing): the page, and its own notice
// and error codes from the URL (`projectsFinancingNotices`, `projectsFinancingErrors`).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsFinancing = defineCatalogue('projectsFinancing', {
  en: {
    title: 'Pay with a loan',
    aMilestone: 'A milestone',
    yourProject: 'Your project',
    lenderLends: '{lender} lends; we pass on your application and show its terms.',
    notOffered: 'Loans for projects are not offered just now.',
    loanTitle: '{amount} over {months} months',
    continueLender: '<link>Continue with the lender</link> (its own checks of who you are).',
    kfsTitle: 'Key facts from the lender',
    offerUntil: 'The lender holds this offer until {date}.',
    readKfs: 'I have read the key facts. The loan and its repayments are between me and {lender}.',
    acceptLoan: 'Accept the loan',
    leftToUse: 'Left to use: <b>{amount}</b>',
    disbursal: '{milestone}, {amount}: {status}',
    lenderPay: 'Have the lender pay {milestone}, {amount}',
    lenderPayNote:
      'The lender sends it into this milestone’s own account, held like any payment until you approve the work.',
    mockPay: 'Stand-in lender: send the transfer (development only)',
    withdraw: 'Withdraw this application',
    applyTitle: 'Apply to {lender}',
    leftToPay: 'Left to pay on your project: {amount}.',
    howMuch: 'How much (₹)',
    months: 'Over how many months',
    send: 'Send my application',
    notYet: 'A loan can be asked for once your project is under contract, for what is left to pay.',
    earlierTitle: 'Earlier applications',
    earlier: '{amount} over {months} months: {status}',
    back: 'Back to your project',
  },
  hi: {
    title: 'लोन से भुगतान करें',
    aMilestone: 'एक माइलस्टोन',
    yourProject: 'आपका प्रोजेक्ट',
    lenderLends:
      '{lender} लोन देता है; हम आपका आवेदन उन तक पहुँचाते हैं और उसकी शर्तें दिखाते हैं।',
    notOffered: 'प्रोजेक्ट के लिए लोन अभी नहीं दिए जा रहे हैं।',
    loanTitle: '{months} महीनों में {amount}',
    continueLender: '<link>ऋणदाता के साथ आगे बढ़ें</link> (आपकी पहचान की उनकी अपनी जाँच)।',
    kfsTitle: 'ऋणदाता से मुख्य तथ्य',
    offerUntil: 'ऋणदाता यह ऑफ़र {date} तक बनाए रखता है।',
    readKfs: 'मैंने मुख्य तथ्य पढ़ लिए हैं। लोन और उसकी किश्तें मेरे और {lender} के बीच हैं।',
    acceptLoan: 'लोन स्वीकार करें',
    leftToUse: 'इस्तेमाल के लिए बाकी: <b>{amount}</b>',
    disbursal: '{milestone}, {amount}: {status}',
    lenderPay: 'ऋणदाता से {milestone} के {amount} चुकवाएँ',
    lenderPayNote:
      'ऋणदाता इसे इस माइलस्टोन के अपने खाते में भेजता है, जहाँ यह किसी भी भुगतान की तरह आपकी मंज़ूरी तक रोका जाता है।',
    mockPay: 'अस्थायी ऋणदाता: ट्रांसफ़र भेजें (सिर्फ़ डेवलपमेंट के लिए)',
    withdraw: 'यह आवेदन वापस लें',
    applyTitle: '{lender} को आवेदन करें',
    leftToPay: 'आपके प्रोजेक्ट पर चुकाने के लिए बाकी: {amount}।',
    howMuch: 'कितना (₹)',
    months: 'कितने महीनों में',
    send: 'मेरा आवेदन भेजें',
    notYet: 'प्रोजेक्ट का अनुबंध हो जाने के बाद, बाकी बची रकम के लिए लोन माँगा जा सकता है।',
    earlierTitle: 'पिछले आवेदन',
    earlier: '{months} महीनों में {amount}: {status}',
    back: 'अपने प्रोजेक्ट पर वापस जाएँ',
  },
  kn: {
    title: 'ಸಾಲದಿಂದ ಪಾವತಿಸಿ',
    aMilestone: 'ಒಂದು ಮೈಲ್‌ಸ್ಟೋನ್',
    yourProject: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್',
    lenderLends:
      '{lender} ಸಾಲ ನೀಡುತ್ತಾರೆ; ನಾವು ನಿಮ್ಮ ಅರ್ಜಿಯನ್ನು ಅವರಿಗೆ ತಲುಪಿಸಿ ಅದರ ಷರತ್ತುಗಳನ್ನು ತೋರಿಸುತ್ತೇವೆ.',
    notOffered: 'ಪ್ರಾಜೆಕ್ಟ್‌ಗಳಿಗೆ ಸಾಲವನ್ನು ಸದ್ಯಕ್ಕೆ ನೀಡಲಾಗುತ್ತಿಲ್ಲ.',
    loanTitle: '{months} ತಿಂಗಳುಗಳಲ್ಲಿ {amount}',
    continueLender: '<link>ಸಾಲದಾತರೊಂದಿಗೆ ಮುಂದುವರಿಯಿರಿ</link> (ನೀವು ಯಾರು ಎಂಬ ಅವರದೇ ಪರಿಶೀಲನೆ).',
    kfsTitle: 'ಸಾಲದಾತರಿಂದ ಪ್ರಮುಖ ಅಂಶಗಳು',
    offerUntil: 'ಸಾಲದಾತರು ಈ ಆಫರ್ ಅನ್ನು {date} ವರೆಗೆ ಹಿಡಿದಿಡುತ್ತಾರೆ.',
    readKfs:
      'ನಾನು ಪ್ರಮುಖ ಅಂಶಗಳನ್ನು ಓದಿದ್ದೇನೆ. ಸಾಲ ಮತ್ತು ಅದರ ಮರುಪಾವತಿಗಳು ನನ್ನ ಮತ್ತು {lender} ನಡುವೆ ಇವೆ.',
    acceptLoan: 'ಸಾಲವನ್ನು ಒಪ್ಪಿಕೊಳ್ಳಿ',
    leftToUse: 'ಬಳಸಲು ಉಳಿದಿರುವುದು: <b>{amount}</b>',
    disbursal: '{milestone}, {amount}: {status}',
    lenderPay: 'ಸಾಲದಾತರಿಂದ {milestone}, {amount} ಪಾವತಿ ಮಾಡಿಸಿ',
    lenderPayNote:
      'ಸಾಲದಾತರು ಇದನ್ನು ಈ ಮೈಲ್‌ಸ್ಟೋನ್‌ನ ಸ್ವಂತ ಖಾತೆಗೆ ಕಳುಹಿಸುತ್ತಾರೆ, ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸುವವರೆಗೆ ಯಾವುದೇ ಪಾವತಿಯಂತೆ ತಡೆಹಿಡಿಯಲಾಗುತ್ತದೆ.',
    mockPay: 'ಬದಲಿ ಸಾಲದಾತರು: ವರ್ಗಾವಣೆಯನ್ನು ಕಳುಹಿಸಿ (ಡೆವಲಪ್‌ಮೆಂಟ್‌ಗೆ ಮಾತ್ರ)',
    withdraw: 'ಈ ಅರ್ಜಿಯನ್ನು ಹಿಂಪಡೆಯಿರಿ',
    applyTitle: '{lender} ಅವರಿಗೆ ಅರ್ಜಿ ಸಲ್ಲಿಸಿ',
    leftToPay: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ನಲ್ಲಿ ಪಾವತಿಸಲು ಉಳಿದಿರುವುದು: {amount}.',
    howMuch: 'ಎಷ್ಟು (₹)',
    months: 'ಎಷ್ಟು ತಿಂಗಳುಗಳಲ್ಲಿ',
    send: 'ನನ್ನ ಅರ್ಜಿಯನ್ನು ಕಳುಹಿಸಿ',
    notYet: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಒಪ್ಪಂದಕ್ಕೆ ಒಳಪಟ್ಟ ನಂತರ, ಪಾವತಿಸಲು ಉಳಿದಿರುವ ಮೊತ್ತಕ್ಕೆ ಸಾಲ ಕೇಳಬಹುದು.',
    earlierTitle: 'ಹಿಂದಿನ ಅರ್ಜಿಗಳು',
    earlier: '{months} ತಿಂಗಳುಗಳಲ್ಲಿ {amount}: {status}',
    back: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಹಿಂತಿರುಗಿ',
  },
});

/** What the financing page says after an action, keyed by the notice code its URL carries. */
export const projectsFinancingNotices = defineCatalogue('projectsFinancingNotices', {
  en: {
    applied_approved:
      'The lender approved your loan. Read the key facts below, then accept to use it.',
    applied_declined: 'The lender declined your application. You can pay your milestones as usual.',
    applied_submitted: 'Your application is with the lender; its decision shows here.',
    accepted: 'Accepted. The lender can now pay your milestones from this loan.',
    withdrawn: 'Your application is withdrawn.',
    lender_asked:
      'We asked the lender to pay this milestone. It shows as paid once their transfer arrives.',
    lender_paid: 'The stand-in lender sent its transfer.',
  },
  hi: {
    applied_approved:
      'ऋणदाता ने आपका लोन मंज़ूर कर दिया है। नीचे मुख्य तथ्य पढ़ें, फिर इसे इस्तेमाल करने के लिए स्वीकार करें।',
    applied_declined:
      'ऋणदाता ने आपका आवेदन अस्वीकार कर दिया है। आप अपने माइलस्टोन का भुगतान हमेशा की तरह कर सकते हैं।',
    applied_submitted: 'आपका आवेदन ऋणदाता के पास है; उनका फ़ैसला यहाँ दिखेगा।',
    accepted: 'स्वीकार हो गया। ऋणदाता अब इस लोन से आपके माइलस्टोन का भुगतान कर सकता है।',
    withdrawn: 'आपका आवेदन वापस ले लिया गया है।',
    lender_asked:
      'हमने ऋणदाता से इस माइलस्टोन का भुगतान करने को कहा है। उनका ट्रांसफ़र आते ही यह भुगतान हुआ दिखेगा।',
    lender_paid: 'अस्थायी ऋणदाता ने अपना ट्रांसफ़र भेज दिया है।',
  },
  kn: {
    applied_approved:
      'ಸಾಲದಾತರು ನಿಮ್ಮ ಸಾಲವನ್ನು ಮಂಜೂರು ಮಾಡಿದ್ದಾರೆ. ಕೆಳಗಿನ ಪ್ರಮುಖ ಅಂಶಗಳನ್ನು ಓದಿ, ನಂತರ ಬಳಸಲು ಒಪ್ಪಿಕೊಳ್ಳಿ.',
    applied_declined:
      'ಸಾಲದಾತರು ನಿಮ್ಮ ಅರ್ಜಿಯನ್ನು ನಿರಾಕರಿಸಿದ್ದಾರೆ. ನಿಮ್ಮ ಮೈಲ್‌ಸ್ಟೋನ್‌ಗಳನ್ನು ಎಂದಿನಂತೆ ಪಾವತಿಸಬಹುದು.',
    applied_submitted: 'ನಿಮ್ಮ ಅರ್ಜಿ ಸಾಲದಾತರ ಬಳಿ ಇದೆ; ಅವರ ನಿರ್ಧಾರ ಇಲ್ಲಿ ಕಾಣಿಸುತ್ತದೆ.',
    accepted: 'ಒಪ್ಪಿಕೊಳ್ಳಲಾಗಿದೆ. ಸಾಲದಾತರು ಈಗ ಈ ಸಾಲದಿಂದ ನಿಮ್ಮ ಮೈಲ್‌ಸ್ಟೋನ್‌ಗಳನ್ನು ಪಾವತಿಸಬಹುದು.',
    withdrawn: 'ನಿಮ್ಮ ಅರ್ಜಿಯನ್ನು ಹಿಂಪಡೆಯಲಾಗಿದೆ.',
    lender_asked:
      'ಈ ಮೈಲ್‌ಸ್ಟೋನ್ ಪಾವತಿಸಲು ನಾವು ಸಾಲದಾತರನ್ನು ಕೇಳಿದ್ದೇವೆ. ಅವರ ವರ್ಗಾವಣೆ ಬಂದ ತಕ್ಷಣ ಇದು ಪಾವತಿಯಾಗಿದೆ ಎಂದು ಕಾಣಿಸುತ್ತದೆ.',
    lender_paid: 'ಬದಲಿ ಸಾಲದಾತರು ತಮ್ಮ ವರ್ಗಾವಣೆಯನ್ನು ಕಳುಹಿಸಿದ್ದಾರೆ.',
  },
});

/** The financing page's own error codes; any other code is the customer area's (errorText). */
export const projectsFinancingErrors = defineCatalogue('projectsFinancingErrors', {
  en: {
    kfs_unread: 'Tick the box to confirm you have read the key facts.',
  },
  hi: {
    kfs_unread: 'यह पुष्टि करने के लिए बॉक्स पर टिक करें कि आपने मुख्य तथ्य पढ़ लिए हैं।',
  },
  kn: {
    kfs_unread: 'ನೀವು ಪ್ರಮುಖ ಅಂಶಗಳನ್ನು ಓದಿದ್ದೀರಿ ಎಂದು ದೃಢೀಕರಿಸಲು ಬಾಕ್ಸ್ ಅನ್ನು ಟಿಕ್ ಮಾಡಿ.',
  },
});
