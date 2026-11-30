// A trade account's credit line: applying to the lender, the key facts, the line and its statements.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const tradeCredit = defineCatalogue('tradeCredit', {
  en: {
    metaTitle: 'Trade credit',
    eyebrow: 'Trade',
    title: 'Trade credit',
    'notice.credit_approved':
      'The lender approved a credit line. Read the key facts below, then accept to use it.',
    'notice.credit_declined':
      'The lender declined the application. You can pay for orders as usual.',
    'notice.credit_submitted': 'Your application is with the lender; its decision shows here.',
    'notice.credit_accepted':
      'Accepted. Choose trade credit at checkout when you buy for your business.',
    'notice.credit_withdrawn': 'Your application is withdrawn.',
    'error.kfs_unread': 'Tick the box to confirm you have read the key facts.',
    forTradeTitle: 'Trade credit is for trade accounts',
    forTradeText:
      'A verified business can apply to our lending partner for a credit line, and its owners pay for its orders with it. <link>Apply for a trade account</link>',
    lenderLends:
      '{lender} lends to your business; we pass on your application, show its terms and let the lender pay your orders. You repay the lender, not us.',
    notOffered: 'Trade credit is not offered just now.',
    lineOf: 'A credit line of {amount}',
    lineAskedFor: 'A credit line of {amount}, asked for',
    continueWithLender: '<link>Continue with the lender</link> (its own checks of your business).',
    figuresUnavailable: 'The lender’s figures cannot be read just now; try again shortly.',
    keyFacts: 'Key facts from the lender',
    offerHeld: 'The lender holds this offer until {date}.',
    readKeyFacts:
      'I have read the key facts. The credit line and its repayments are between my business and {lender}.',
    accept: 'Accept the credit line',
    ordersPaid: 'Orders paid with it',
    drawdown: '<link>Order of {date}</link>, {amount}: {status}',
    stopUsing: 'Stop using this credit line',
    withdraw: 'Withdraw this application',
    applyTo: 'Apply to {lender}',
    applyFor: 'For {business}: a limit the lender reviews after {months} months.',
    limitLabel: 'Credit limit you ask for (₹)',
    send: 'Send my application',
    onceVerified:
      'A credit line can be asked for once your trade account is verified. <link>See your trade account</link>',
    repaidTitle: 'Repayments the lender received',
    statementsTitle: 'The lender’s statements',
    period: 'Period',
    paidForOrders: 'Paid for orders',
    repaid: 'Repaid',
    owedAtEnd: 'Owed at the end',
    dueBy: 'Due by',
    fromTo: '{from} to {to}',
    nothingDue: 'Nothing due',
    statementsUnavailable: 'The lender’s statements cannot be read just now.',
    earlierTitle: 'Earlier applications',
  },
  hi: {
    metaTitle: 'ट्रेड क्रेडिट',
    eyebrow: 'ट्रेड',
    title: 'ट्रेड क्रेडिट',
    'notice.credit_approved':
      'ऋणदाता ने क्रेडिट लाइन मंज़ूर की है। नीचे मुख्य तथ्य पढ़ें, फिर इसका इस्तेमाल करने के लिए स्वीकार करें।',
    'notice.credit_declined':
      'ऋणदाता ने आवेदन अस्वीकार कर दिया। आप ऑर्डर का भुगतान हमेशा की तरह कर सकते हैं।',
    'notice.credit_submitted': 'आपका आवेदन ऋणदाता के पास है; उसका फ़ैसला यहाँ दिखेगा।',
    'notice.credit_accepted':
      'स्वीकार किया गया। अपने व्यवसाय के लिए खरीदते समय चेकआउट पर ट्रेड क्रेडिट चुनें।',
    'notice.credit_withdrawn': 'आपका आवेदन वापस ले लिया गया है।',
    'error.kfs_unread': 'पुष्टि करने के लिए बॉक्स पर टिक करें कि आपने मुख्य तथ्य पढ़ लिए हैं।',
    forTradeTitle: 'ट्रेड क्रेडिट ट्रेड खातों के लिए है',
    forTradeText:
      'सत्यापित व्यवसाय हमारे ऋण साझेदार से क्रेडिट लाइन के लिए आवेदन कर सकता है, और उसके मालिक उससे उसके ऑर्डर का भुगतान करते हैं। <link>ट्रेड खाते के लिए आवेदन करें</link>',
    lenderLends:
      '{lender} आपके व्यवसाय को ऋण देता है; हम आपका आवेदन आगे भेजते हैं, उसकी शर्तें दिखाते हैं और ऋणदाता को आपके ऑर्डर का भुगतान करने देते हैं। आप ऋणदाता को चुकाते हैं, हमें नहीं।',
    notOffered: 'ट्रेड क्रेडिट अभी उपलब्ध नहीं है।',
    lineOf: '{amount} की क्रेडिट लाइन',
    lineAskedFor: '{amount} की क्रेडिट लाइन, माँगी गई',
    continueWithLender: '<link>ऋणदाता के साथ आगे बढ़ें</link> (आपके व्यवसाय की उसकी अपनी जाँच)।',
    figuresUnavailable: 'ऋणदाता के आँकड़े अभी पढ़े नहीं जा सकते; थोड़ी देर में फिर कोशिश करें।',
    keyFacts: 'ऋणदाता से मुख्य तथ्य',
    offerHeld: 'ऋणदाता यह ऑफ़र {date} तक रखता है।',
    readKeyFacts:
      'मैंने मुख्य तथ्य पढ़ लिए हैं। क्रेडिट लाइन और उसकी अदायगी मेरे व्यवसाय और {lender} के बीच है।',
    accept: 'क्रेडिट लाइन स्वीकार करें',
    ordersPaid: 'इससे भुगतान किए गए ऑर्डर',
    drawdown: '<link>{date} का ऑर्डर</link>, {amount}: {status}',
    stopUsing: 'इस क्रेडिट लाइन का इस्तेमाल बंद करें',
    withdraw: 'यह आवेदन वापस लें',
    applyTo: '{lender} को आवेदन करें',
    applyFor: '{business} के लिए: एक सीमा जिसकी ऋणदाता {months} महीने बाद समीक्षा करता है।',
    limitLabel: 'आप जो क्रेडिट सीमा माँगते हैं (₹)',
    send: 'मेरा आवेदन भेजें',
    onceVerified:
      'आपका ट्रेड खाता सत्यापित होने के बाद क्रेडिट लाइन माँगी जा सकती है। <link>अपना ट्रेड खाता देखें</link>',
    repaidTitle: 'ऋणदाता को मिली अदायगियाँ',
    statementsTitle: 'ऋणदाता के स्टेटमेंट',
    period: 'अवधि',
    paidForOrders: 'ऑर्डर के लिए भुगतान',
    repaid: 'चुकाया गया',
    owedAtEnd: 'अंत में बकाया',
    dueBy: 'देय तिथि',
    fromTo: '{from} से {to}',
    nothingDue: 'कुछ देय नहीं',
    statementsUnavailable: 'ऋणदाता के स्टेटमेंट अभी पढ़े नहीं जा सकते।',
    earlierTitle: 'पिछले आवेदन',
  },
  kn: {
    metaTitle: 'ಟ್ರೇಡ್ ಕ್ರೆಡಿಟ್',
    eyebrow: 'ಟ್ರೇಡ್',
    title: 'ಟ್ರೇಡ್ ಕ್ರೆಡಿಟ್',
    'notice.credit_approved':
      'ಸಾಲದಾತರು ಕ್ರೆಡಿಟ್ ಲೈನ್ ಮಂಜೂರು ಮಾಡಿದ್ದಾರೆ. ಕೆಳಗಿನ ಮುಖ್ಯ ಅಂಶಗಳನ್ನು ಓದಿ, ನಂತರ ಬಳಸಲು ಒಪ್ಪಿಕೊಳ್ಳಿ.',
    'notice.credit_declined':
      'ಸಾಲದಾತರು ಅರ್ಜಿಯನ್ನು ತಿರಸ್ಕರಿಸಿದ್ದಾರೆ. ನೀವು ಎಂದಿನಂತೆ ಆರ್ಡರ್‌ಗಳಿಗೆ ಪಾವತಿಸಬಹುದು.',
    'notice.credit_submitted': 'ನಿಮ್ಮ ಅರ್ಜಿ ಸಾಲದಾತರ ಬಳಿ ಇದೆ; ಅವರ ನಿರ್ಧಾರ ಇಲ್ಲಿ ಕಾಣಿಸುತ್ತದೆ.',
    'notice.credit_accepted':
      'ಒಪ್ಪಿಕೊಳ್ಳಲಾಗಿದೆ. ನಿಮ್ಮ ವ್ಯವಹಾರಕ್ಕಾಗಿ ಖರೀದಿಸುವಾಗ ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ಟ್ರೇಡ್ ಕ್ರೆಡಿಟ್ ಆಯ್ಕೆಮಾಡಿ.',
    'notice.credit_withdrawn': 'ನಿಮ್ಮ ಅರ್ಜಿಯನ್ನು ಹಿಂಪಡೆಯಲಾಗಿದೆ.',
    'error.kfs_unread': 'ನೀವು ಮುಖ್ಯ ಅಂಶಗಳನ್ನು ಓದಿದ್ದೀರಿ ಎಂದು ಖಚಿತಪಡಿಸಲು ಬಾಕ್ಸ್ ಟಿಕ್ ಮಾಡಿ.',
    forTradeTitle: 'ಟ್ರೇಡ್ ಕ್ರೆಡಿಟ್ ಟ್ರೇಡ್ ಖಾತೆಗಳಿಗಾಗಿ',
    forTradeText:
      'ಪರಿಶೀಲಿತ ವ್ಯವಹಾರವು ನಮ್ಮ ಸಾಲ ಪಾಲುದಾರರಿಗೆ ಕ್ರೆಡಿಟ್ ಲೈನ್‌ಗಾಗಿ ಅರ್ಜಿ ಸಲ್ಲಿಸಬಹುದು, ಮತ್ತು ಅದರ ಮಾಲೀಕರು ಅದರಿಂದ ಅದರ ಆರ್ಡರ್‌ಗಳಿಗೆ ಪಾವತಿಸುತ್ತಾರೆ. <link>ಟ್ರೇಡ್ ಖಾತೆಗೆ ಅರ್ಜಿ ಸಲ್ಲಿಸಿ</link>',
    lenderLends:
      '{lender} ನಿಮ್ಮ ವ್ಯವಹಾರಕ್ಕೆ ಸಾಲ ನೀಡುತ್ತದೆ; ನಾವು ನಿಮ್ಮ ಅರ್ಜಿಯನ್ನು ಮುಂದೆ ಕಳುಹಿಸುತ್ತೇವೆ, ಅದರ ನಿಯಮಗಳನ್ನು ತೋರಿಸುತ್ತೇವೆ ಮತ್ತು ಸಾಲದಾತರು ನಿಮ್ಮ ಆರ್ಡರ್‌ಗಳಿಗೆ ಪಾವತಿಸಲು ಬಿಡುತ್ತೇವೆ. ನೀವು ಸಾಲದಾತರಿಗೆ ಮರುಪಾವತಿಸುತ್ತೀರಿ, ನಮಗಲ್ಲ.',
    notOffered: 'ಟ್ರೇಡ್ ಕ್ರೆಡಿಟ್ ಈಗ ನೀಡಲಾಗುತ್ತಿಲ್ಲ.',
    lineOf: '{amount} ಕ್ರೆಡಿಟ್ ಲೈನ್',
    lineAskedFor: '{amount} ಕ್ರೆಡಿಟ್ ಲೈನ್, ಕೇಳಲಾಗಿದೆ',
    continueWithLender:
      '<link>ಸಾಲದಾತರೊಂದಿಗೆ ಮುಂದುವರಿಸಿ</link> (ನಿಮ್ಮ ವ್ಯವಹಾರದ ಅವರ ಸ್ವಂತ ಪರಿಶೀಲನೆ).',
    figuresUnavailable:
      'ಸಾಲದಾತರ ಅಂಕಿಅಂಶಗಳನ್ನು ಈಗ ಓದಲಾಗುತ್ತಿಲ್ಲ; ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    keyFacts: 'ಸಾಲದಾತರಿಂದ ಮುಖ್ಯ ಅಂಶಗಳು',
    offerHeld: 'ಸಾಲದಾತರು ಈ ಆಫರ್ ಅನ್ನು {date} ವರೆಗೆ ಇಡುತ್ತಾರೆ.',
    readKeyFacts:
      'ನಾನು ಮುಖ್ಯ ಅಂಶಗಳನ್ನು ಓದಿದ್ದೇನೆ. ಕ್ರೆಡಿಟ್ ಲೈನ್ ಮತ್ತು ಅದರ ಮರುಪಾವತಿಗಳು ನನ್ನ ವ್ಯವಹಾರ ಮತ್ತು {lender} ನಡುವೆ ಇವೆ.',
    accept: 'ಕ್ರೆಡಿಟ್ ಲೈನ್ ಒಪ್ಪಿಕೊಳ್ಳಿ',
    ordersPaid: 'ಇದರಿಂದ ಪಾವತಿಸಿದ ಆರ್ಡರ್‌ಗಳು',
    drawdown: '<link>{date} ರ ಆರ್ಡರ್</link>, {amount}: {status}',
    stopUsing: 'ಈ ಕ್ರೆಡಿಟ್ ಲೈನ್ ಬಳಸುವುದನ್ನು ನಿಲ್ಲಿಸಿ',
    withdraw: 'ಈ ಅರ್ಜಿಯನ್ನು ಹಿಂಪಡೆಯಿರಿ',
    applyTo: '{lender} ಗೆ ಅರ್ಜಿ ಸಲ್ಲಿಸಿ',
    applyFor: '{business} ಗಾಗಿ: ಸಾಲದಾತರು {months} ತಿಂಗಳ ನಂತರ ಪರಿಶೀಲಿಸುವ ಮಿತಿ.',
    limitLabel: 'ನೀವು ಕೇಳುವ ಕ್ರೆಡಿಟ್ ಮಿತಿ (₹)',
    send: 'ನನ್ನ ಅರ್ಜಿ ಕಳುಹಿಸಿ',
    onceVerified:
      'ನಿಮ್ಮ ಟ್ರೇಡ್ ಖಾತೆ ಪರಿಶೀಲಿತವಾದ ನಂತರ ಕ್ರೆಡಿಟ್ ಲೈನ್ ಕೇಳಬಹುದು. <link>ನಿಮ್ಮ ಟ್ರೇಡ್ ಖಾತೆ ನೋಡಿ</link>',
    repaidTitle: 'ಸಾಲದಾತರು ಪಡೆದ ಮರುಪಾವತಿಗಳು',
    statementsTitle: 'ಸಾಲದಾತರ ಸ್ಟೇಟ್‌ಮೆಂಟ್‌ಗಳು',
    period: 'ಅವಧಿ',
    paidForOrders: 'ಆರ್ಡರ್‌ಗಳಿಗೆ ಪಾವತಿಸಿದ್ದು',
    repaid: 'ಮರುಪಾವತಿಸಿದ್ದು',
    owedAtEnd: 'ಕೊನೆಯಲ್ಲಿ ಬಾಕಿ',
    dueBy: 'ಪಾವತಿಯ ಕೊನೆಯ ದಿನ',
    fromTo: '{from} ರಿಂದ {to}',
    nothingDue: 'ಏನೂ ಬಾಕಿ ಇಲ್ಲ',
    statementsUnavailable: 'ಸಾಲದಾತರ ಸ್ಟೇಟ್‌ಮೆಂಟ್‌ಗಳನ್ನು ಈಗ ಓದಲಾಗುತ್ತಿಲ್ಲ.',
    earlierTitle: 'ಹಿಂದಿನ ಅರ್ಜಿಗಳು',
  },
});
