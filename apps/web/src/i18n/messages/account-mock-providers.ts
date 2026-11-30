// The mock payment and e-sign pages (development and CI only): paying and signing in a test.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountMockProviders = defineCatalogue('accountMockProviders', {
  en: {
    payMetaTitle: 'Pay (test)',
    payBadge: 'Test payment page',
    payAmount: 'Pay {amount}',
    escrowNote:
      'This stands in for the payment aggregator. The money is held in escrow, not paid to anyone, until you approve the work.',
    linkNote:
      'This stands in for the payment aggregator’s payment link. The money goes to the business that sent it.',
    payFailed: 'The payment could not be recorded; try again.',
    payEmi: 'Pay by {issuer} card EMI over {months} months (test)',
    payUpi: 'Pay by UPI (test)',
    cancel: 'Cancel',
    signMetaTitle: 'Sign the contract (test)',
    signBadge: 'Test signing page',
    signed: 'Signed',
    declined: 'Declined',
    backToPro: 'Back to Pro',
    signTitle: 'Sign the contract',
    signNote:
      'This stands in for the e-sign provider until it is chosen. Signing here records your signature as the provider would.',
    signFailed: 'The signature could not be recorded; try again.',
    signAs: '{role, select, vendor {Sign as the vendor} other {Sign as the customer}}',
    decline: 'Decline',
  },
  hi: {
    payMetaTitle: 'भुगतान (टेस्ट)',
    payBadge: 'टेस्ट भुगतान पेज',
    payAmount: '{amount} चुकाएँ',
    escrowNote:
      'यह पेज भुगतान एग्रीगेटर की जगह है। पैसा एस्क्रो में रखा जाता है, किसी को नहीं दिया जाता, जब तक आप काम को मंज़ूरी नहीं देते।',
    linkNote:
      'यह पेज भुगतान एग्रीगेटर के भुगतान लिंक की जगह है। पैसा उस बिज़नेस को जाता है जिसने इसे भेजा।',
    payFailed: 'भुगतान दर्ज नहीं हो सका; फिर से कोशिश करें।',
    payEmi: '{issuer} कार्ड EMI से {months} महीनों में चुकाएँ (टेस्ट)',
    payUpi: 'UPI से चुकाएँ (टेस्ट)',
    cancel: 'रद्द करें',
    signMetaTitle: 'कॉन्ट्रैक्ट पर साइन करें (टेस्ट)',
    signBadge: 'टेस्ट साइनिंग पेज',
    signed: 'साइन हो गया',
    declined: 'मना किया गया',
    backToPro: 'Pro पर वापस जाएँ',
    signTitle: 'कॉन्ट्रैक्ट पर साइन करें',
    signNote:
      'जब तक ई-साइन प्रदाता चुना नहीं जाता, यह पेज उसकी जगह है। यहाँ साइन करने से आपका हस्ताक्षर वैसे ही दर्ज होता है जैसे प्रदाता करता।',
    signFailed: 'हस्ताक्षर दर्ज नहीं हो सका; फिर से कोशिश करें।',
    signAs:
      '{role, select, vendor {वेंडर के रूप में साइन करें} other {ग्राहक के रूप में साइन करें}}',
    decline: 'मना करें',
  },
  kn: {
    payMetaTitle: 'ಪಾವತಿ (ಪರೀಕ್ಷೆ)',
    payBadge: 'ಪರೀಕ್ಷಾ ಪಾವತಿ ಪುಟ',
    payAmount: '{amount} ಪಾವತಿಸಿ',
    escrowNote:
      'ಇದು ಪಾವತಿ ಅಗ್ರಿಗೇಟರ್‌ನ ಬದಲಿಗೆ ಇರುವ ಪುಟ. ನೀವು ಕೆಲಸವನ್ನು ಒಪ್ಪುವವರೆಗೆ ಹಣವನ್ನು ಎಸ್ಕ್ರೋದಲ್ಲಿ ಇಡಲಾಗುತ್ತದೆ, ಯಾರಿಗೂ ಪಾವತಿಸಲಾಗುವುದಿಲ್ಲ.',
    linkNote:
      'ಇದು ಪಾವತಿ ಅಗ್ರಿಗೇಟರ್‌ನ ಪಾವತಿ ಲಿಂಕ್‌ನ ಬದಲಿಗೆ ಇರುವ ಪುಟ. ಹಣ ಇದನ್ನು ಕಳುಹಿಸಿದ ವ್ಯವಹಾರಕ್ಕೆ ಹೋಗುತ್ತದೆ.',
    payFailed: 'ಪಾವತಿಯನ್ನು ದಾಖಲಿಸಲಾಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    payEmi: '{issuer} ಕಾರ್ಡ್ EMI ಮೂಲಕ {months} ತಿಂಗಳುಗಳಲ್ಲಿ ಪಾವತಿಸಿ (ಪರೀಕ್ಷೆ)',
    payUpi: 'UPI ಮೂಲಕ ಪಾವತಿಸಿ (ಪರೀಕ್ಷೆ)',
    cancel: 'ರದ್ದುಮಾಡಿ',
    signMetaTitle: 'ಒಪ್ಪಂದಕ್ಕೆ ಸಹಿ ಮಾಡಿ (ಪರೀಕ್ಷೆ)',
    signBadge: 'ಪರೀಕ್ಷಾ ಸಹಿ ಪುಟ',
    signed: 'ಸಹಿ ಮಾಡಲಾಗಿದೆ',
    declined: 'ನಿರಾಕರಿಸಲಾಗಿದೆ',
    backToPro: 'Pro ಗೆ ಹಿಂತಿರುಗಿ',
    signTitle: 'ಒಪ್ಪಂದಕ್ಕೆ ಸಹಿ ಮಾಡಿ',
    signNote:
      'ಇ-ಸಹಿ ಒದಗಿಸುವವರನ್ನು ಆರಿಸುವವರೆಗೆ ಇದು ಅವರ ಬದಲಿಗೆ ಇರುವ ಪುಟ. ಇಲ್ಲಿ ಸಹಿ ಮಾಡಿದರೆ ಒದಗಿಸುವವರು ಮಾಡುವಂತೆಯೇ ನಿಮ್ಮ ಸಹಿ ದಾಖಲಾಗುತ್ತದೆ.',
    signFailed: 'ಸಹಿಯನ್ನು ದಾಖಲಿಸಲಾಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    signAs: '{role, select, vendor {ವೆಂಡರ್ ಆಗಿ ಸಹಿ ಮಾಡಿ} other {ಗ್ರಾಹಕರಾಗಿ ಸಹಿ ಮಾಡಿ}}',
    decline: 'ನಿರಾಕರಿಸಿ',
  },
});
