// The EMI calculator (/calculator, TF-UI-10): what an amount costs a month on the plans our payment
// partner's banks offer. Every figure is theirs, from core-api; the page only words it.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const publicCalculator = defineCatalogue('publicCalculator', {
  en: {
    title: 'EMI calculator',
    metaDescription:
      'See what an amount costs a month on the EMI plans our payment partner’s banks offer, before you pay.',
    eyebrow: 'Pay over time',
    lede: 'Enter an amount to see the EMI plans the banks offer on it: the monthly payment, for how long, and what the loan costs. The figures are the banks’, worked out for your amount.',
    formTitle: 'Your amount',
    amountLabel: 'Amount in rupees',
    amountHelp: 'Between {min} and {max}, in whole rupees.',
    show: 'Show the plans',
    invalid: 'Enter an amount between {min} and {max}, in whole rupees.',
    plansFor: 'Plans for {amount}',
    colBank: 'Bank',
    colPlan: 'What you pay',
    noCost: 'No-cost',
    none: 'No plan is offered for {amount} right now. Try another amount, or ask us about paying for a project one milestone at a time.',
    failed: 'We could not get the banks’ plans just now. Please try again in a minute.',
    payLater: 'Pay later with {names}',
    note: 'Indicative: the bank confirms the plan and its rate when you pay. Loans are the banks’ and our payment partner’s, never {brand}’s.',
    projectsTitle: 'Paying for a project',
    projectsText:
      'A project is paid one milestone at a time, and each payment is held until you approve the work. Ask us about a loan for the whole project when you sign.',
    talkToUs: 'Talk to us',
  },
  hi: {
    title: 'EMI कैलकुलेटर',
    metaDescription:
      'भुगतान से पहले देखें कि हमारे पेमेंट पार्टनर के बैंकों की EMI योजनाओं पर किसी रकम की हर महीने कितनी किस्त बनती है।',
    eyebrow: 'किस्तों में भुगतान',
    lede: 'कोई रकम डालें और देखें कि बैंक उस पर कौन-सी EMI योजनाएँ देते हैं: मासिक किस्त, कितने समय के लिए, और लोन की लागत। आँकड़े बैंकों के हैं, आपकी रकम के लिए निकाले गए।',
    formTitle: 'आपकी रकम',
    amountLabel: 'रकम रुपयों में',
    amountHelp: '{min} और {max} के बीच, पूरे रुपयों में।',
    show: 'योजनाएँ दिखाएँ',
    invalid: '{min} और {max} के बीच की रकम पूरे रुपयों में डालें।',
    plansFor: '{amount} के लिए योजनाएँ',
    colBank: 'बैंक',
    colPlan: 'आप क्या चुकाते हैं',
    noCost: 'बिना ब्याज',
    none: 'अभी {amount} के लिए कोई योजना नहीं है। कोई और रकम आज़माएँ, या प्रोजेक्ट का भुगतान एक बार में एक चरण करने के बारे में हमसे पूछें।',
    failed: 'अभी हम बैंकों की योजनाएँ नहीं ला सके। कृपया एक मिनट बाद फिर कोशिश करें।',
    payLater: '{names} के साथ बाद में भुगतान करें',
    note: 'अनुमानित: भुगतान के समय बैंक योजना और उसकी दर की पुष्टि करता है। लोन बैंकों और हमारे पेमेंट पार्टनर के होते हैं, {brand} के कभी नहीं।',
    projectsTitle: 'प्रोजेक्ट का भुगतान',
    projectsText:
      'प्रोजेक्ट का भुगतान एक बार में एक चरण होता है, और हर भुगतान काम मंज़ूर करने तक रोका जाता है। साइन करते समय पूरे प्रोजेक्ट के लिए लोन के बारे में हमसे पूछें।',
    talkToUs: 'हमसे बात करें',
  },
  kn: {
    title: 'EMI ಕ್ಯಾಲ್ಕುಲೇಟರ್',
    metaDescription:
      'ಪಾವತಿಸುವ ಮೊದಲು, ನಮ್ಮ ಪೇಮೆಂಟ್ ಪಾರ್ಟ್‌ನರ್‌ನ ಬ್ಯಾಂಕ್‌ಗಳ EMI ಯೋಜನೆಗಳಲ್ಲಿ ಒಂದು ಮೊತ್ತಕ್ಕೆ ತಿಂಗಳಿಗೆ ಎಷ್ಟು ಆಗುತ್ತದೆ ನೋಡಿ.',
    eyebrow: 'ಕಂತುಗಳಲ್ಲಿ ಪಾವತಿ',
    lede: 'ಒಂದು ಮೊತ್ತ ನಮೂದಿಸಿ, ಅದರ ಮೇಲೆ ಬ್ಯಾಂಕ್‌ಗಳು ನೀಡುವ EMI ಯೋಜನೆಗಳನ್ನು ನೋಡಿ: ತಿಂಗಳ ಕಂತು, ಎಷ್ಟು ಕಾಲ, ಮತ್ತು ಸಾಲದ ವೆಚ್ಚ. ಅಂಕಿಗಳು ಬ್ಯಾಂಕ್‌ಗಳದ್ದು, ನಿಮ್ಮ ಮೊತ್ತಕ್ಕೆ ಲೆಕ್ಕ ಹಾಕಿದವು.',
    formTitle: 'ನಿಮ್ಮ ಮೊತ್ತ',
    amountLabel: 'ರೂಪಾಯಿಗಳಲ್ಲಿ ಮೊತ್ತ',
    amountHelp: '{min} ಮತ್ತು {max} ನಡುವೆ, ಪೂರ್ಣ ರೂಪಾಯಿಗಳಲ್ಲಿ.',
    show: 'ಯೋಜನೆಗಳನ್ನು ತೋರಿಸಿ',
    invalid: '{min} ಮತ್ತು {max} ನಡುವಿನ ಮೊತ್ತವನ್ನು ಪೂರ್ಣ ರೂಪಾಯಿಗಳಲ್ಲಿ ನಮೂದಿಸಿ.',
    plansFor: '{amount} ಗಾಗಿ ಯೋಜನೆಗಳು',
    colBank: 'ಬ್ಯಾಂಕ್',
    colPlan: 'ನೀವು ಪಾವತಿಸುವುದು',
    noCost: 'ಬಡ್ಡಿರಹಿತ',
    none: 'ಸದ್ಯಕ್ಕೆ {amount} ಗೆ ಯಾವ ಯೋಜನೆಯೂ ಇಲ್ಲ. ಬೇರೆ ಮೊತ್ತ ಪ್ರಯತ್ನಿಸಿ, ಅಥವಾ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಒಂದು ಬಾರಿಗೆ ಒಂದು ಹಂತ ಪಾವತಿಸುವ ಬಗ್ಗೆ ನಮ್ಮನ್ನು ಕೇಳಿ.',
    failed:
      'ಈಗ ಬ್ಯಾಂಕ್‌ಗಳ ಯೋಜನೆಗಳನ್ನು ಪಡೆಯಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಒಂದು ನಿಮಿಷದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    payLater: '{names} ಮೂಲಕ ನಂತರ ಪಾವತಿಸಿ',
    note: 'ಅಂದಾಜು: ನೀವು ಪಾವತಿಸುವಾಗ ಬ್ಯಾಂಕ್ ಯೋಜನೆ ಮತ್ತು ಅದರ ದರವನ್ನು ಖಚಿತಪಡಿಸುತ್ತದೆ. ಸಾಲಗಳು ಬ್ಯಾಂಕ್‌ಗಳು ಮತ್ತು ನಮ್ಮ ಪೇಮೆಂಟ್ ಪಾರ್ಟ್‌ನರ್‌ನವು, {brand} ನದು ಎಂದಿಗೂ ಅಲ್ಲ.',
    projectsTitle: 'ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಪಾವತಿ',
    projectsText:
      'ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಒಂದು ಬಾರಿಗೆ ಒಂದು ಹಂತ ಪಾವತಿಸಲಾಗುತ್ತದೆ, ಪ್ರತಿ ಪಾವತಿಯನ್ನು ನೀವು ಕೆಲಸ ಅನುಮೋದಿಸುವವರೆಗೆ ತಡೆಹಿಡಿಯಲಾಗುತ್ತದೆ. ಸಹಿ ಮಾಡುವಾಗ ಇಡೀ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಸಾಲದ ಬಗ್ಗೆ ನಮ್ಮನ್ನು ಕೇಳಿ.',
    talkToUs: 'ನಮ್ಮೊಂದಿಗೆ ಮಾತನಾಡಿ',
  },
});
