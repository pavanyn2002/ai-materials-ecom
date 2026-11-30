// A material order paid by bank transfer (docs/design/material-bank-transfer.md §6; plan
// TD-13): the choice at checkout, and the order's transfer page beside the milestone's transfer
// panel: the parts it pays, the price and goods kept until the account closes, the exact-amount
// rules, the warning before cancelling, and each transfer received with what became of it.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const ordersCheckoutTransfer = defineCatalogue('ordersCheckoutTransfer', {
  en: {
    metaTitle: 'Pay by bank transfer',
    choice: 'Pay {amount} by bank transfer (NEFT, RTGS, IMPS or UPI) within {hours} hours',
    choiceHint:
      'We open an account for this order alone. Your price is kept until it closes; nothing to upload.',
    title: 'Pay this order by bank transfer',
    backToOrder: 'Your order',
    partsTitle: 'What this transfer pays',
    partOrder: 'Seller part {n}: {amount}',
    partInstallation: 'Installation {n}: {amount}',
    keptTitle: 'While your money is on its way',
    priceKept: 'Your price is kept until {when} (India time); it does not change meanwhile.',
    stockKept: 'The goods are held for you until then.',
    stockNotKept:
      'The goods are not held after the first half hour: if they sell meanwhile, that part is refunded when your transfer arrives.',
    ruleShort:
      'A transfer short of the amount is returned to the account it came from at once; send the whole amount again.',
    ruleExcess: 'Anything over the amount is returned to the account it came from.',
    ruleLate:
      'A transfer after the account closes, after you cancel, or a second one after payment, is returned in full.',
    ruleReturnDays: 'Returns reach your account in the bank’s usual working days.',
    cancelWarning:
      'If you have already sent the money, do not cancel: a transfer that arrives after a cancel goes back to your account, not to this order.',
    creditsTitle: 'Transfers received',
    noCredits: 'Nothing has arrived yet. A transfer shows here within minutes of reaching us.',
    creditFunded: '{amount} on {when}: paid your order',
    creditExcess: '{amount} on {when}: paid your order; what was over is returned',
    creditShort: '{amount} on {when}: short of the amount, returned',
    creditLate: '{amount} on {when}: came after the order closed, returned',
    creditDuplicate: '{amount} on {when}: a second payment, returned',
    creditReturned: '{amount} on {when}: returned',
    returnState: 'Returned {amount}: {state}',
    utr: 'Bank reference (UTR) {utr}',
    returnDone: 'back with you',
    returnFailed: 'did not reach you; we are sending it again',
    returnOnWay: 'on its way to you',
    unverified:
      'We cannot confirm this order’s account just now. Do not send money: cancel and pay at checkout, or ask support.',
    closedWaiting:
      'The account has closed. If you sent the money in time, it is being confirmed; otherwise it comes back to you.',
    paid: 'Your transfer paid this order.',
    lapsed:
      'The account closed before the order was paid, or the order was cancelled. Any transfer is returned to the account it came from.',
    checkAgain: 'Check for my transfer',
  },
  hi: {
    metaTitle: 'बैंक ट्रांसफ़र से भुगतान करें',
    choice: '{hours} घंटों के भीतर बैंक ट्रांसफ़र (NEFT, RTGS, IMPS या UPI) से {amount} चुकाएँ',
    choiceHint:
      'हम सिर्फ़ इस ऑर्डर के लिए एक खाता खोलते हैं। खाता बंद होने तक आपकी कीमत बनी रहती है; कुछ भी अपलोड नहीं करना है।',
    title: 'इस ऑर्डर का भुगतान बैंक ट्रांसफ़र से करें',
    backToOrder: 'आपका ऑर्डर',
    partsTitle: 'यह ट्रांसफ़र किसका भुगतान करता है',
    partOrder: 'विक्रेता का हिस्सा {n}: {amount}',
    partInstallation: 'इंस्टॉलेशन {n}: {amount}',
    keptTitle: 'जब तक आपका पैसा रास्ते में है',
    priceKept: '{when} (भारतीय समय) तक आपकी कीमत बनी रहती है; इस बीच यह नहीं बदलती।',
    stockKept: 'तब तक सामान आपके लिए रखा जाता है।',
    stockNotKept:
      'पहले आधे घंटे के बाद सामान नहीं रखा जाता: अगर इस बीच बिक जाए, तो आपका ट्रांसफ़र आने पर उस हिस्से का रिफ़ंड होता है।',
    ruleShort:
      'रकम से कम का ट्रांसफ़र तुरंत उसी खाते में लौटा दिया जाता है जिससे आया था; पूरी रकम फिर से भेजें।',
    ruleExcess: 'रकम से ज़्यादा भेजा गया पैसा उसी खाते में लौटा दिया जाता है जिससे आया था।',
    ruleLate:
      'खाता बंद होने के बाद, आपके रद्द करने के बाद, या भुगतान के बाद दूसरा ट्रांसफ़र पूरा लौटा दिया जाता है।',
    ruleReturnDays: 'लौटाया गया पैसा बैंक के सामान्य कार्य-दिवसों में आपके खाते में पहुँचता है।',
    cancelWarning:
      'अगर आप पैसा भेज चुके हैं, तो रद्द न करें: रद्द करने के बाद आया ट्रांसफ़र आपके खाते में लौटता है, इस ऑर्डर में नहीं जाता।',
    creditsTitle: 'मिले हुए ट्रांसफ़र',
    noCredits: 'अभी कुछ नहीं आया है। ट्रांसफ़र हम तक पहुँचने के कुछ मिनटों में यहाँ दिखता है।',
    creditFunded: '{when} को {amount}: आपके ऑर्डर का भुगतान हुआ',
    creditExcess: '{when} को {amount}: आपके ऑर्डर का भुगतान हुआ; ज़्यादा रकम लौटाई जा रही है',
    creditShort: '{when} को {amount}: रकम से कम, लौटाया गया',
    creditLate: '{when} को {amount}: ऑर्डर बंद होने के बाद आया, लौटाया गया',
    creditDuplicate: '{when} को {amount}: दूसरा भुगतान, लौटाया गया',
    creditReturned: '{when} को {amount}: लौटाया गया',
    returnState: 'लौटाए गए {amount}: {state}',
    utr: 'बैंक संदर्भ (UTR) {utr}',
    returnDone: 'आप तक पहुँच गया',
    returnFailed: 'आप तक नहीं पहुँचा; हम इसे फिर से भेज रहे हैं',
    returnOnWay: 'आपकी ओर आ रहा है',
    unverified:
      'हम अभी इस ऑर्डर के खाते की पुष्टि नहीं कर सकते। पैसा न भेजें: रद्द करें और चेकआउट पर भुगतान करें, या सहायता से पूछें।',
    closedWaiting:
      'खाता बंद हो गया है। अगर आपने समय पर पैसा भेजा था, तो उसकी पुष्टि हो रही है; नहीं तो वह आपको लौट आएगा।',
    paid: 'आपके ट्रांसफ़र से इस ऑर्डर का भुगतान हो गया।',
    lapsed:
      'ऑर्डर का भुगतान होने से पहले खाता बंद हो गया, या ऑर्डर रद्द हो गया। कोई भी ट्रांसफ़र उसी खाते में लौटाया जाता है जिससे आया था।',
    checkAgain: 'मेरा ट्रांसफ़र देखें',
  },
  kn: {
    metaTitle: 'ಬ್ಯಾಂಕ್ ವರ್ಗಾವಣೆಯ ಮೂಲಕ ಪಾವತಿಸಿ',
    choice:
      '{hours} ಗಂಟೆಗಳೊಳಗೆ ಬ್ಯಾಂಕ್ ವರ್ಗಾವಣೆಯ (NEFT, RTGS, IMPS ಅಥವಾ UPI) ಮೂಲಕ {amount} ಪಾವತಿಸಿ',
    choiceHint:
      'ಈ ಆರ್ಡರ್‌ಗಾಗಿ ಮಾತ್ರ ನಾವು ಒಂದು ಖಾತೆ ತೆರೆಯುತ್ತೇವೆ. ಅದು ಮುಚ್ಚುವವರೆಗೆ ನಿಮ್ಮ ಬೆಲೆ ಉಳಿಯುತ್ತದೆ; ಏನನ್ನೂ ಅಪ್‌ಲೋಡ್ ಮಾಡಬೇಕಿಲ್ಲ.',
    title: 'ಈ ಆರ್ಡರ್ ಅನ್ನು ಬ್ಯಾಂಕ್ ವರ್ಗಾವಣೆಯ ಮೂಲಕ ಪಾವತಿಸಿ',
    backToOrder: 'ನಿಮ್ಮ ಆರ್ಡರ್',
    partsTitle: 'ಈ ವರ್ಗಾವಣೆ ಯಾವುದಕ್ಕೆ ಪಾವತಿಸುತ್ತದೆ',
    partOrder: 'ಮಾರಾಟಗಾರರ ಭಾಗ {n}: {amount}',
    partInstallation: 'ಅಳವಡಿಕೆ {n}: {amount}',
    keptTitle: 'ನಿಮ್ಮ ಹಣ ದಾರಿಯಲ್ಲಿರುವಾಗ',
    priceKept: '{when} (ಭಾರತೀಯ ಸಮಯ) ವರೆಗೆ ನಿಮ್ಮ ಬೆಲೆ ಉಳಿಯುತ್ತದೆ; ಈ ನಡುವೆ ಅದು ಬದಲಾಗುವುದಿಲ್ಲ.',
    stockKept: 'ಅಲ್ಲಿಯವರೆಗೆ ಸರಕುಗಳನ್ನು ನಿಮಗಾಗಿ ಇರಿಸಲಾಗುತ್ತದೆ.',
    stockNotKept:
      'ಮೊದಲ ಅರ್ಧ ಗಂಟೆಯ ನಂತರ ಸರಕುಗಳನ್ನು ಇರಿಸಲಾಗುವುದಿಲ್ಲ: ಈ ನಡುವೆ ಮಾರಾಟವಾದರೆ, ನಿಮ್ಮ ವರ್ಗಾವಣೆ ಬಂದಾಗ ಆ ಭಾಗವನ್ನು ಮರುಪಾವತಿಸಲಾಗುತ್ತದೆ.',
    ruleShort:
      'ಮೊತ್ತಕ್ಕಿಂತ ಕಡಿಮೆ ವರ್ಗಾವಣೆಯನ್ನು ಅದು ಬಂದ ಖಾತೆಗೆ ತಕ್ಷಣ ಹಿಂತಿರುಗಿಸಲಾಗುತ್ತದೆ; ಪೂರ್ಣ ಮೊತ್ತವನ್ನು ಮತ್ತೆ ಕಳುಹಿಸಿ.',
    ruleExcess: 'ಮೊತ್ತಕ್ಕಿಂತ ಹೆಚ್ಚು ಕಳುಹಿಸಿದ್ದನ್ನು ಅದು ಬಂದ ಖಾತೆಗೆ ಹಿಂತಿರುಗಿಸಲಾಗುತ್ತದೆ.',
    ruleLate:
      'ಖಾತೆ ಮುಚ್ಚಿದ ನಂತರ, ನೀವು ರದ್ದುಗೊಳಿಸಿದ ನಂತರ, ಅಥವಾ ಪಾವತಿಯ ನಂತರದ ಎರಡನೇ ವರ್ಗಾವಣೆಯನ್ನು ಪೂರ್ಣವಾಗಿ ಹಿಂತಿರುಗಿಸಲಾಗುತ್ತದೆ.',
    ruleReturnDays: 'ಹಿಂತಿರುಗಿದ ಹಣ ಬ್ಯಾಂಕಿನ ಸಾಮಾನ್ಯ ಕೆಲಸದ ದಿನಗಳಲ್ಲಿ ನಿಮ್ಮ ಖಾತೆಗೆ ತಲುಪುತ್ತದೆ.',
    cancelWarning:
      'ನೀವು ಈಗಾಗಲೇ ಹಣ ಕಳುಹಿಸಿದ್ದರೆ, ರದ್ದುಗೊಳಿಸಬೇಡಿ: ರದ್ದುಗೊಳಿಸಿದ ನಂತರ ಬರುವ ವರ್ಗಾವಣೆ ನಿಮ್ಮ ಖಾತೆಗೆ ಹಿಂತಿರುಗುತ್ತದೆ, ಈ ಆರ್ಡರ್‌ಗೆ ಹೋಗುವುದಿಲ್ಲ.',
    creditsTitle: 'ಸ್ವೀಕರಿಸಿದ ವರ್ಗಾವಣೆಗಳು',
    noCredits: 'ಇನ್ನೂ ಏನೂ ಬಂದಿಲ್ಲ. ವರ್ಗಾವಣೆ ನಮ್ಮನ್ನು ತಲುಪಿದ ಕೆಲವು ನಿಮಿಷಗಳಲ್ಲಿ ಇಲ್ಲಿ ಕಾಣಿಸುತ್ತದೆ.',
    creditFunded: '{when} ರಂದು {amount}: ನಿಮ್ಮ ಆರ್ಡರ್ ಪಾವತಿಯಾಯಿತು',
    creditExcess:
      '{when} ರಂದು {amount}: ನಿಮ್ಮ ಆರ್ಡರ್ ಪಾವತಿಯಾಯಿತು; ಹೆಚ್ಚಿನದನ್ನು ಹಿಂತಿರುಗಿಸಲಾಗುತ್ತಿದೆ',
    creditShort: '{when} ರಂದು {amount}: ಮೊತ್ತಕ್ಕಿಂತ ಕಡಿಮೆ, ಹಿಂತಿರುಗಿಸಲಾಗಿದೆ',
    creditLate: '{when} ರಂದು {amount}: ಆರ್ಡರ್ ಮುಚ್ಚಿದ ನಂತರ ಬಂದಿದೆ, ಹಿಂತಿರುಗಿಸಲಾಗಿದೆ',
    creditDuplicate: '{when} ರಂದು {amount}: ಎರಡನೇ ಪಾವತಿ, ಹಿಂತಿರುಗಿಸಲಾಗಿದೆ',
    creditReturned: '{when} ರಂದು {amount}: ಹಿಂತಿರುಗಿಸಲಾಗಿದೆ',
    returnState: 'ಹಿಂತಿರುಗಿದ {amount}: {state}',
    utr: 'ಬ್ಯಾಂಕ್ ಉಲ್ಲೇಖ (UTR) {utr}',
    returnDone: 'ನಿಮ್ಮನ್ನು ತಲುಪಿದೆ',
    returnFailed: 'ನಿಮ್ಮನ್ನು ತಲುಪಲಿಲ್ಲ; ನಾವು ಅದನ್ನು ಮತ್ತೆ ಕಳುಹಿಸುತ್ತಿದ್ದೇವೆ',
    returnOnWay: 'ನಿಮ್ಮತ್ತ ಬರುತ್ತಿದೆ',
    unverified:
      'ಈ ಆರ್ಡರ್‌ನ ಖಾತೆಯನ್ನು ನಾವು ಈಗ ದೃಢಪಡಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ. ಹಣ ಕಳುಹಿಸಬೇಡಿ: ರದ್ದುಗೊಳಿಸಿ ಮತ್ತು ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ಪಾವತಿಸಿ, ಅಥವಾ ಸಹಾಯವನ್ನು ಕೇಳಿ.',
    closedWaiting:
      'ಖಾತೆ ಮುಚ್ಚಿದೆ. ನೀವು ಸಮಯಕ್ಕೆ ಹಣ ಕಳುಹಿಸಿದ್ದರೆ, ಅದನ್ನು ದೃಢಪಡಿಸಲಾಗುತ್ತಿದೆ; ಇಲ್ಲದಿದ್ದರೆ ಅದು ನಿಮಗೆ ಹಿಂತಿರುಗುತ್ತದೆ.',
    paid: 'ನಿಮ್ಮ ವರ್ಗಾವಣೆಯಿಂದ ಈ ಆರ್ಡರ್ ಪಾವತಿಯಾಯಿತು.',
    lapsed:
      'ಆರ್ಡರ್ ಪಾವತಿಯಾಗುವ ಮೊದಲು ಖಾತೆ ಮುಚ್ಚಿತು, ಅಥವಾ ಆರ್ಡರ್ ರದ್ದಾಯಿತು. ಯಾವುದೇ ವರ್ಗಾವಣೆಯನ್ನು ಅದು ಬಂದ ಖಾತೆಗೆ ಹಿಂತಿರುಗಿಸಲಾಗುತ್ತದೆ.',
    checkAgain: 'ನನ್ನ ವರ್ಗಾವಣೆಯನ್ನು ಪರಿಶೀಲಿಸಿ',
  },
});
