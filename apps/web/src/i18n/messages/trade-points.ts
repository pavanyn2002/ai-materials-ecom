// A trade account's points on the Trade page: the balance, redeeming into a coupon, the history.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const tradePoints = defineCatalogue('tradePoints', {
  en: {
    cannotRedeem: 'You can make a coupon from {min}; you have {balance}.',
    pointsToUse: 'Points to use',
    redeemHint:
      'At least {min} (worth {worth}). Points pay at most 1/{multiple} of an order’s goods, so a coupon needs a cart of {multiple} times its value: {min} need a cart of {goods} or more. It runs {days} days, and points not used come back after it ends.',
    makeCoupon: 'Make a coupon',
    noPoints:
      'No points yet. Your business earns them on what it buys, once each order is delivered and kept past its return window.',
    historyLatest: 'Points history, the latest {n}',
    history: 'Points history',
    when: 'When',
    what: 'What',
    points: 'Points',
    title: 'Trade points',
    balance: '<span>{points}</span>worth {worth} off later orders',
    expiry: '{points} expire on {date}; use them before then.',
    rules:
      'Points are a discount on later orders: never cash, and they cannot be passed on. A return or refund takes back the points its order earned; the oldest points are used and expire first.',
  },
  hi: {
    cannotRedeem: 'आप {min} से कूपन बना सकते हैं; आपके पास {balance} हैं।',
    pointsToUse: 'इस्तेमाल करने के पॉइंट',
    redeemHint:
      'कम से कम {min} ({worth} के)। पॉइंट किसी ऑर्डर के सामान का अधिकतम 1/{multiple} हिस्सा चुकाते हैं, इसलिए कूपन के लिए उसके मूल्य के {multiple} गुना का कार्ट चाहिए: {min} के लिए {goods} या उससे ज़्यादा का कार्ट चाहिए। यह {days} दिन चलता है, और इस्तेमाल न हुए पॉइंट इसके खत्म होने के बाद वापस आ जाते हैं।',
    makeCoupon: 'कूपन बनाएँ',
    noPoints:
      'अभी कोई पॉइंट नहीं। आपका व्यवसाय अपनी खरीद पर पॉइंट कमाता है, जब हर ऑर्डर डिलीवर हो जाए और उसकी वापसी की अवधि बीत जाए।',
    historyLatest: 'पॉइंट का इतिहास, नवीनतम {n}',
    history: 'पॉइंट का इतिहास',
    when: 'कब',
    what: 'क्या',
    points: 'पॉइंट',
    title: 'ट्रेड पॉइंट',
    balance: '<span>{points}</span>बाद के ऑर्डर पर {worth} की छूट',
    expiry: '{points} की अवधि {date} को खत्म होगी; उससे पहले इस्तेमाल करें।',
    rules:
      'पॉइंट बाद के ऑर्डर पर छूट हैं: कभी नकद नहीं, और इन्हें किसी और को नहीं दिया जा सकता। वापसी या रिफ़ंड पर उस ऑर्डर से कमाए पॉइंट वापस ले लिए जाते हैं; सबसे पुराने पॉइंट पहले इस्तेमाल होते हैं और पहले खत्म होते हैं।',
  },
  kn: {
    cannotRedeem: 'ನೀವು {min} ರಿಂದ ಕೂಪನ್ ಮಾಡಬಹುದು; ನಿಮ್ಮ ಬಳಿ {balance} ಇವೆ.',
    pointsToUse: 'ಬಳಸಬೇಕಾದ ಪಾಯಿಂಟ್‌ಗಳು',
    redeemHint:
      'ಕನಿಷ್ಠ {min} ({worth} ಮೌಲ್ಯ). ಪಾಯಿಂಟ್‌ಗಳು ಆರ್ಡರ್‌ನ ಸರಕುಗಳ ಗರಿಷ್ಠ 1/{multiple} ಭಾಗವನ್ನು ಪಾವತಿಸುತ್ತವೆ, ಆದ್ದರಿಂದ ಕೂಪನ್‌ಗೆ ಅದರ ಮೌಲ್ಯದ {multiple} ಪಟ್ಟು ಕಾರ್ಟ್ ಬೇಕು: {min} ಗೆ {goods} ಅಥವಾ ಹೆಚ್ಚಿನ ಕಾರ್ಟ್ ಬೇಕು. ಇದು {days} ದಿನ ಇರುತ್ತದೆ, ಮತ್ತು ಬಳಸದ ಪಾಯಿಂಟ್‌ಗಳು ಅದು ಮುಗಿದ ನಂತರ ಹಿಂದಿರುಗುತ್ತವೆ.',
    makeCoupon: 'ಕೂಪನ್ ಮಾಡಿ',
    noPoints:
      'ಇನ್ನೂ ಪಾಯಿಂಟ್‌ಗಳಿಲ್ಲ. ಪ್ರತಿ ಆರ್ಡರ್ ಡೆಲಿವರಿ ಆಗಿ ಅದರ ಹಿಂದಿರುಗಿಸುವ ಅವಧಿ ದಾಟಿದ ನಂತರ ನಿಮ್ಮ ವ್ಯವಹಾರ ತಾನು ಖರೀದಿಸಿದ್ದರ ಮೇಲೆ ಅವುಗಳನ್ನು ಗಳಿಸುತ್ತದೆ.',
    historyLatest: 'ಪಾಯಿಂಟ್‌ಗಳ ಇತಿಹಾಸ, ಇತ್ತೀಚಿನ {n}',
    history: 'ಪಾಯಿಂಟ್‌ಗಳ ಇತಿಹಾಸ',
    when: 'ಯಾವಾಗ',
    what: 'ಏನು',
    points: 'ಪಾಯಿಂಟ್‌ಗಳು',
    title: 'ಟ್ರೇಡ್ ಪಾಯಿಂಟ್‌ಗಳು',
    balance: '<span>{points}</span>ಮುಂದಿನ ಆರ್ಡರ್‌ಗಳಲ್ಲಿ {worth} ರಿಯಾಯಿತಿ',
    expiry: '{points} ಅವಧಿ {date} ರಂದು ಮುಗಿಯುತ್ತದೆ; ಅದಕ್ಕೂ ಮೊದಲು ಬಳಸಿ.',
    rules:
      'ಪಾಯಿಂಟ್‌ಗಳು ಮುಂದಿನ ಆರ್ಡರ್‌ಗಳ ಮೇಲಿನ ರಿಯಾಯಿತಿ: ಎಂದಿಗೂ ನಗದು ಅಲ್ಲ, ಮತ್ತು ಅವುಗಳನ್ನು ಬೇರೆಯವರಿಗೆ ನೀಡಲಾಗದು. ಹಿಂದಿರುಗಿಸುವಿಕೆ ಅಥವಾ ರೀಫಂಡ್ ಆ ಆರ್ಡರ್ ಗಳಿಸಿದ ಪಾಯಿಂಟ್‌ಗಳನ್ನು ಹಿಂಪಡೆಯುತ್ತದೆ; ಹಳೆಯ ಪಾಯಿಂಟ್‌ಗಳನ್ನು ಮೊದಲು ಬಳಸಲಾಗುತ್ತದೆ ಮತ್ತು ಮೊದಲು ಅವಧಿ ಮುಗಿಯುತ್ತದೆ.',
  },
});
