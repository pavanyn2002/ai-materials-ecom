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
    linkPaidTitle: 'Paid {amount}',
    linkPaidNote: 'The test payment is recorded. You can close this page.',
    mandateMetaTitle: 'Authorise the mandate (test)',
    mandateBadge: 'Test mandate page',
    mandateTitle: 'Authorise the monthly mandate',
    mandateNote:
      'This stands in for the payment aggregator’s mandate page. Authorising here charges nothing now; the monthly charges follow as the aggregator would make them.',
    mandateFailed: 'The mandate could not be recorded; try again.',
    mandateAuthorise: 'Authorise (test)',
    consultMetaTitle: 'Video call (test)',
    consultBadge: 'Test video call page',
    consultTitle: 'Your video call would open here',
    consultNote:
      'This stands in for the video meeting provider. With a real provider, this link opens the call itself at the booked time.',
    consultBack: 'Back to the booking',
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
    linkPaidTitle: '{amount} चुका दिए गए',
    linkPaidNote: 'टेस्ट भुगतान दर्ज हो गया है। आप यह पेज बंद कर सकते हैं।',
    mandateMetaTitle: 'मैंडेट को मंज़ूरी दें (टेस्ट)',
    mandateBadge: 'टेस्ट मैंडेट पेज',
    mandateTitle: 'मासिक मैंडेट को मंज़ूरी दें',
    mandateNote:
      'यह पेज भुगतान एग्रीगेटर के मैंडेट पेज की जगह है। यहाँ मंज़ूरी देने पर अभी कुछ नहीं कटता; मासिक शुल्क बाद में वैसे ही लगते हैं जैसे एग्रीगेटर लगाता।',
    mandateFailed: 'मैंडेट दर्ज नहीं हो सका; फिर से कोशिश करें।',
    mandateAuthorise: 'मंज़ूरी दें (टेस्ट)',
    consultMetaTitle: 'वीडियो कॉल (टेस्ट)',
    consultBadge: 'टेस्ट वीडियो कॉल पेज',
    consultTitle: 'आपकी वीडियो कॉल यहाँ खुलती',
    consultNote:
      'यह पेज वीडियो मीटिंग प्रदाता की जगह है। असली प्रदाता के साथ, यह लिंक बुक किए गए समय पर सीधे कॉल खोलता है।',
    consultBack: 'बुकिंग पर वापस जाएँ',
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
    linkPaidTitle: '{amount} ಪಾವತಿಸಲಾಗಿದೆ',
    linkPaidNote: 'ಪರೀಕ್ಷಾ ಪಾವತಿಯನ್ನು ದಾಖಲಿಸಲಾಗಿದೆ. ನೀವು ಈ ಪುಟವನ್ನು ಮುಚ್ಚಬಹುದು.',
    mandateMetaTitle: 'ಮ್ಯಾಂಡೇಟ್ ಅನ್ನು ಅನುಮೋದಿಸಿ (ಪರೀಕ್ಷೆ)',
    mandateBadge: 'ಪರೀಕ್ಷಾ ಮ್ಯಾಂಡೇಟ್ ಪುಟ',
    mandateTitle: 'ಮಾಸಿಕ ಮ್ಯಾಂಡೇಟ್ ಅನ್ನು ಅನುಮೋದಿಸಿ',
    mandateNote:
      'ಇದು ಪಾವತಿ ಅಗ್ರಿಗೇಟರ್‌ನ ಮ್ಯಾಂಡೇಟ್ ಪುಟದ ಬದಲಿಗೆ ಇರುವ ಪುಟ. ಇಲ್ಲಿ ಅನುಮೋದಿಸಿದರೆ ಈಗ ಏನೂ ಕಡಿತವಾಗುವುದಿಲ್ಲ; ಮಾಸಿಕ ಶುಲ್ಕಗಳು ಅಗ್ರಿಗೇಟರ್ ಮಾಡುವಂತೆಯೇ ನಂತರ ಬರುತ್ತವೆ.',
    mandateFailed: 'ಮ್ಯಾಂಡೇಟ್ ಅನ್ನು ದಾಖಲಿಸಲಾಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    mandateAuthorise: 'ಅನುಮೋದಿಸಿ (ಪರೀಕ್ಷೆ)',
    consultMetaTitle: 'ವೀಡಿಯೊ ಕರೆ (ಪರೀಕ್ಷೆ)',
    consultBadge: 'ಪರೀಕ್ಷಾ ವೀಡಿಯೊ ಕರೆ ಪುಟ',
    consultTitle: 'ನಿಮ್ಮ ವೀಡಿಯೊ ಕರೆ ಇಲ್ಲಿ ತೆರೆಯುತ್ತಿತ್ತು',
    consultNote:
      'ಇದು ವೀಡಿಯೊ ಸಭೆ ಒದಗಿಸುವವರ ಬದಲಿಗೆ ಇರುವ ಪುಟ. ನಿಜವಾದ ಒದಗಿಸುವವರೊಂದಿಗೆ, ಈ ಲಿಂಕ್ ಕಾಯ್ದಿರಿಸಿದ ಸಮಯದಲ್ಲಿ ಕರೆಯನ್ನೇ ತೆರೆಯುತ್ತದೆ.',
    consultBack: 'ಬುಕಿಂಗ್‌ಗೆ ಹಿಂತಿರುಗಿ',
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
