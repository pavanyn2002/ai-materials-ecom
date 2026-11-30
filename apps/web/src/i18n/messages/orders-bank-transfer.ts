// A milestone paid by bank transfer (components/account/bank-transfer.tsx): what to send, where,
// the rules, and how the transfer ended.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const ordersBankTransfer = defineCatalogue('ordersBankTransfer', {
  en: {
    bank: 'Bank',
    beneficiary: 'Beneficiary',
    copyName: 'Copy the name',
    accountNumber: 'Account number',
    copyAccount: 'Copy the account number',
    ifsc: 'IFSC',
    copyIfsc: 'Copy the IFSC',
    reference: 'Reference',
    copyReference: 'Copy the reference',
    beforeYouSend: 'Before you send',
    escrowExact:
      'Send exactly {due} by NEFT, RTGS or IMPS from your bank account, with the reference above.',
    escrowHeld:
      'Your money is held by the bank in this project’s escrow account, under the agreement between you, your contractor and the bank. It is paid to the contractor only when you approve the milestone, as for every milestone.',
    escrowOneTransfer:
      'Send all of it in one transfer before the account closes. A smaller transfer goes back to the account it came from, and anything over the amount goes back too.',
    toPay: 'To pay',
    received: 'Received so far',
    stillToSend: 'Still to send',
    send: 'Send {due}',
    closes: 'The account closes on <b>{when}</b> (India time).',
    closesPartPaid:
      'The account closes on <b>{when}</b> (India time). Your transfers so far are in; send the rest.',
    byBankEscrow: 'Into the escrow account, by NEFT, RTGS or IMPS',
    byBank: 'By NEFT, RTGS or IMPS',
    byUpi: 'By UPI',
    upiLabel: 'UPI QR code to pay {name}',
    upiId: 'UPI ID',
    copyUpi: 'Copy the UPI ID',
    ruleExact: 'Send exactly {due}, from any bank account or UPI app.',
    ruleOneTransfer:
      'Send all of it in one transfer before the account closes. A smaller transfer goes back to the account it came from straight away, and you send the whole amount again.',
    ruleOver: 'Anything you send over the amount goes back to the account it came from.',
    ruleMatched:
      'Each transfer is matched to this payment by the account it reaches, by itself. There is no reference to type and nothing to upload.',
    ruleOnly: 'This account is for this payment only; do not save it as a payee.',
    allIn:
      'All {amount} is in. We are confirming it; the milestone shows as paid in and held in a moment.',
    closedShort:
      'The account closed before the payment arrived. Any transfer that was short has gone back to the account it came from; nothing was taken.',
    payAgain: 'Pay this milestone again',
  },
  hi: {
    bank: 'बैंक',
    beneficiary: 'लाभार्थी',
    copyName: 'नाम कॉपी करें',
    accountNumber: 'खाता नंबर',
    copyAccount: 'खाता नंबर कॉपी करें',
    ifsc: 'IFSC',
    copyIfsc: 'IFSC कॉपी करें',
    reference: 'रेफ़रेंस',
    copyReference: 'रेफ़रेंस कॉपी करें',
    beforeYouSend: 'भेजने से पहले',
    escrowExact:
      'ऊपर दिए रेफ़रेंस के साथ, अपने बैंक खाते से NEFT, RTGS या IMPS द्वारा ठीक {due} भेजें।',
    escrowHeld:
      'आपका पैसा बैंक इस प्रोजेक्ट के एस्क्रो खाते में रखता है, आपके, आपके ठेकेदार और बैंक के बीच हुए समझौते के तहत। हर चरण की तरह, यह ठेकेदार को तभी चुकाया जाता है जब आप चरण को मंज़ूरी देते हैं।',
    escrowOneTransfer:
      'खाता बंद होने से पहले पूरी रकम एक ही ट्रांसफ़र में भेजें। कम रकम का ट्रांसफ़र उसी खाते में वापस चला जाता है जिससे आया था, और रकम से ज़्यादा भेजा गया पैसा भी वापस जाता है।',
    toPay: 'चुकाना है',
    received: 'अब तक मिला',
    stillToSend: 'अभी भेजना बाकी',
    send: '{due} भेजें',
    closes: 'खाता <b>{when}</b> (भारतीय समय) को बंद होता है।',
    closesPartPaid:
      'खाता <b>{when}</b> (भारतीय समय) को बंद होता है। अब तक के आपके ट्रांसफ़र आ गए हैं; बाकी भेजें।',
    byBankEscrow: 'एस्क्रो खाते में, NEFT, RTGS या IMPS द्वारा',
    byBank: 'NEFT, RTGS या IMPS द्वारा',
    byUpi: 'UPI द्वारा',
    upiLabel: '{name} को भुगतान करने के लिए UPI QR कोड',
    upiId: 'UPI आईडी',
    copyUpi: 'UPI आईडी कॉपी करें',
    ruleExact: 'किसी भी बैंक खाते या UPI ऐप से ठीक {due} भेजें।',
    ruleOneTransfer:
      'खाता बंद होने से पहले पूरी रकम एक ही ट्रांसफ़र में भेजें। कम रकम का ट्रांसफ़र तुरंत उसी खाते में वापस चला जाता है जिससे आया था, और आपको पूरी रकम फिर से भेजनी होती है।',
    ruleOver: 'रकम से ज़्यादा भेजा गया पैसा उसी खाते में वापस जाता है जिससे आया था।',
    ruleMatched:
      'हर ट्रांसफ़र इस भुगतान से अपने आप, उस खाते के ज़रिए मिलाया जाता है जिसमें वह पहुँचता है। कोई रेफ़रेंस लिखना नहीं है और कुछ अपलोड नहीं करना है।',
    ruleOnly: 'यह खाता सिर्फ़ इसी भुगतान के लिए है; इसे पेयी के रूप में न सहेजें।',
    allIn:
      'पूरे {amount} आ गए हैं। हम इसकी पुष्टि कर रहे हैं; थोड़ी देर में चरण जमा और रोका गया दिखेगा।',
    closedShort:
      'भुगतान आने से पहले खाता बंद हो गया। कम रकम वाला कोई भी ट्रांसफ़र उसी खाते में वापस चला गया है जिससे आया था; कुछ नहीं लिया गया।',
    payAgain: 'इस चरण का फिर से भुगतान करें',
  },
  kn: {
    bank: 'ಬ್ಯಾಂಕ್',
    beneficiary: 'ಫಲಾನುಭವಿ',
    copyName: 'ಹೆಸರು ನಕಲಿಸಿ',
    accountNumber: 'ಖಾತೆ ಸಂಖ್ಯೆ',
    copyAccount: 'ಖಾತೆ ಸಂಖ್ಯೆ ನಕಲಿಸಿ',
    ifsc: 'IFSC',
    copyIfsc: 'IFSC ನಕಲಿಸಿ',
    reference: 'ರೆಫರೆನ್ಸ್',
    copyReference: 'ರೆಫರೆನ್ಸ್ ನಕಲಿಸಿ',
    beforeYouSend: 'ಕಳುಹಿಸುವ ಮೊದಲು',
    escrowExact:
      'ಮೇಲಿನ ರೆಫರೆನ್ಸ್ ಜೊತೆಗೆ, ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆಯಿಂದ NEFT, RTGS ಅಥವಾ IMPS ಮೂಲಕ ನಿಖರವಾಗಿ {due} ಕಳುಹಿಸಿ.',
    escrowHeld:
      'ನಿಮ್ಮ ಹಣವನ್ನು ಬ್ಯಾಂಕ್ ಈ ಪ್ರಾಜೆಕ್ಟ್‌ನ ಎಸ್ಕ್ರೋ ಖಾತೆಯಲ್ಲಿ ಇಡುತ್ತದೆ, ನಿಮ್ಮ, ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರ ಮತ್ತು ಬ್ಯಾಂಕ್ ನಡುವಿನ ಒಪ್ಪಂದದ ಪ್ರಕಾರ. ಪ್ರತಿ ಹಂತದಂತೆ, ನೀವು ಹಂತವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ ಅದನ್ನು ಗುತ್ತಿಗೆದಾರರಿಗೆ ಪಾವತಿಸಲಾಗುತ್ತದೆ.',
    escrowOneTransfer:
      'ಖಾತೆ ಮುಚ್ಚುವ ಮೊದಲು ಪೂರ್ತಿ ಮೊತ್ತವನ್ನು ಒಂದೇ ವರ್ಗಾವಣೆಯಲ್ಲಿ ಕಳುಹಿಸಿ. ಕಡಿಮೆ ಮೊತ್ತದ ವರ್ಗಾವಣೆ ಅದು ಬಂದ ಖಾತೆಗೆ ವಾಪಸ್ ಹೋಗುತ್ತದೆ, ಮತ್ತು ಮೊತ್ತಕ್ಕಿಂತ ಹೆಚ್ಚಿನದೂ ವಾಪಸ್ ಹೋಗುತ್ತದೆ.',
    toPay: 'ಪಾವತಿಸಬೇಕಾದದ್ದು',
    received: 'ಇಲ್ಲಿಯವರೆಗೆ ಬಂದದ್ದು',
    stillToSend: 'ಇನ್ನೂ ಕಳುಹಿಸಬೇಕಾದದ್ದು',
    send: '{due} ಕಳುಹಿಸಿ',
    closes: 'ಖಾತೆ <b>{when}</b> (ಭಾರತೀಯ ಸಮಯ) ರಂದು ಮುಚ್ಚುತ್ತದೆ.',
    closesPartPaid:
      'ಖಾತೆ <b>{when}</b> (ಭಾರತೀಯ ಸಮಯ) ರಂದು ಮುಚ್ಚುತ್ತದೆ. ಇಲ್ಲಿಯವರೆಗಿನ ನಿಮ್ಮ ವರ್ಗಾವಣೆಗಳು ಬಂದಿವೆ; ಉಳಿದದ್ದನ್ನು ಕಳುಹಿಸಿ.',
    byBankEscrow: 'ಎಸ್ಕ್ರೋ ಖಾತೆಗೆ, NEFT, RTGS ಅಥವಾ IMPS ಮೂಲಕ',
    byBank: 'NEFT, RTGS ಅಥವಾ IMPS ಮೂಲಕ',
    byUpi: 'UPI ಮೂಲಕ',
    upiLabel: '{name} ಅವರಿಗೆ ಪಾವತಿಸಲು UPI QR ಕೋಡ್',
    upiId: 'UPI ಐಡಿ',
    copyUpi: 'UPI ಐಡಿ ನಕಲಿಸಿ',
    ruleExact: 'ಯಾವುದೇ ಬ್ಯಾಂಕ್ ಖಾತೆ ಅಥವಾ UPI ಆ್ಯಪ್‌ನಿಂದ ನಿಖರವಾಗಿ {due} ಕಳುಹಿಸಿ.',
    ruleOneTransfer:
      'ಖಾತೆ ಮುಚ್ಚುವ ಮೊದಲು ಪೂರ್ತಿ ಮೊತ್ತವನ್ನು ಒಂದೇ ವರ್ಗಾವಣೆಯಲ್ಲಿ ಕಳುಹಿಸಿ. ಕಡಿಮೆ ಮೊತ್ತದ ವರ್ಗಾವಣೆ ತಕ್ಷಣ ಅದು ಬಂದ ಖಾತೆಗೆ ವಾಪಸ್ ಹೋಗುತ್ತದೆ, ಮತ್ತು ನೀವು ಪೂರ್ತಿ ಮೊತ್ತವನ್ನು ಮತ್ತೆ ಕಳುಹಿಸಬೇಕು.',
    ruleOver: 'ಮೊತ್ತಕ್ಕಿಂತ ಹೆಚ್ಚು ಕಳುಹಿಸಿದ್ದು ಅದು ಬಂದ ಖಾತೆಗೆ ವಾಪಸ್ ಹೋಗುತ್ತದೆ.',
    ruleMatched:
      'ಪ್ರತಿ ವರ್ಗಾವಣೆಯನ್ನು ಅದು ತಲುಪುವ ಖಾತೆಯ ಮೂಲಕ ತಾನಾಗಿಯೇ ಈ ಪಾವತಿಗೆ ಹೊಂದಿಸಲಾಗುತ್ತದೆ. ಯಾವ ರೆಫರೆನ್ಸ್ ಟೈಪ್ ಮಾಡಬೇಕಿಲ್ಲ ಮತ್ತು ಏನನ್ನೂ ಅಪ್‌ಲೋಡ್ ಮಾಡಬೇಕಿಲ್ಲ.',
    ruleOnly: 'ಈ ಖಾತೆ ಈ ಪಾವತಿಗೆ ಮಾತ್ರ; ಇದನ್ನು ಪೇಯೀ ಆಗಿ ಉಳಿಸಬೇಡಿ.',
    allIn:
      'ಪೂರ್ತಿ {amount} ಬಂದಿದೆ. ನಾವು ಅದನ್ನು ದೃಢಪಡಿಸುತ್ತಿದ್ದೇವೆ; ಸ್ವಲ್ಪ ಹೊತ್ತಿನಲ್ಲಿ ಹಂತ ಪಾವತಿಸಲಾಗಿದೆ ಮತ್ತು ತಡೆಹಿಡಿಯಲಾಗಿದೆ ಎಂದು ಕಾಣುತ್ತದೆ.',
    closedShort:
      'ಪಾವತಿ ಬರುವ ಮೊದಲೇ ಖಾತೆ ಮುಚ್ಚಿತು. ಕಡಿಮೆ ಇದ್ದ ಯಾವುದೇ ವರ್ಗಾವಣೆ ಅದು ಬಂದ ಖಾತೆಗೆ ವಾಪಸ್ ಹೋಗಿದೆ; ಏನನ್ನೂ ತೆಗೆದುಕೊಂಡಿಲ್ಲ.',
    payAgain: 'ಈ ಹಂತಕ್ಕೆ ಮತ್ತೆ ಪಾವತಿಸಿ',
  },
});
