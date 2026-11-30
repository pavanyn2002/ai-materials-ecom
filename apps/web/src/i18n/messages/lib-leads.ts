// The site's lead form in words (lib/leads.ts): the call-back promise and the form's outcome.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libLeads = defineCatalogue('libLeads', {
  en: {
    midnight: 'midnight',
    noon: '12 noon',
    am: '{hour} am',
    pm: '{hour} pm',
    hours: '{n, plural, =1 {# hour} other {# hours}}',
    minutes: '{n, plural, =1 {# minute} other {# minutes}}',
    callBack: 'within {within}, {open} to {close}',
    sent: 'Thank you. We will call you back within {within}, between {open} and {close}.',
    invalid: 'Check your name and mobile number, and tick the box so we may call you.',
    limited: 'Too many requests from here just now; try again in a minute or call us.',
    failed: 'We could not send that just now. Try again, or call us.',
  },
  hi: {
    midnight: 'आधी रात',
    noon: 'दोपहर 12 बजे',
    am: 'सुबह {hour} बजे',
    pm: 'शाम {hour} बजे',
    hours: '{n, plural, =1 {# घंटे} other {# घंटे}}',
    minutes: '{n, plural, =1 {# मिनट} other {# मिनट}}',
    callBack: '{within} के अंदर, {open} से {close} तक',
    sent: 'धन्यवाद। हम {open} से {close} के बीच, {within} के अंदर आपको वापस कॉल करेंगे।',
    invalid: 'अपना नाम और मोबाइल नंबर जाँचें, और बॉक्स पर टिक करें ताकि हम आपको कॉल कर सकें।',
    limited: 'अभी यहाँ से बहुत सारे अनुरोध आए हैं; एक मिनट में फिर से कोशिश करें या हमें कॉल करें।',
    failed: 'हम अभी इसे भेज नहीं सके। फिर से कोशिश करें, या हमें कॉल करें।',
  },
  kn: {
    midnight: 'ಮಧ್ಯರಾತ್ರಿ',
    noon: 'ಮಧ್ಯಾಹ್ನ 12',
    am: 'ಬೆಳಿಗ್ಗೆ {hour}',
    pm: 'ಸಂಜೆ {hour}',
    hours: '{n, plural, =1 {# ಗಂಟೆ} other {# ಗಂಟೆಗಳು}}',
    minutes: '{n, plural, =1 {# ನಿಮಿಷ} other {# ನಿಮಿಷಗಳು}}',
    callBack: '{within} ಒಳಗೆ, {open} ರಿಂದ {close} ವರೆಗೆ',
    sent: 'ಧನ್ಯವಾದಗಳು. ನಾವು {open} ಮತ್ತು {close} ನಡುವೆ, {within} ಒಳಗೆ ನಿಮಗೆ ಮರಳಿ ಕರೆ ಮಾಡುತ್ತೇವೆ.',
    invalid:
      'ನಿಮ್ಮ ಹೆಸರು ಮತ್ತು ಮೊಬೈಲ್ ಸಂಖ್ಯೆ ಪರಿಶೀಲಿಸಿ, ಮತ್ತು ನಾವು ನಿಮಗೆ ಕರೆ ಮಾಡಲು ಬಾಕ್ಸ್ ಟಿಕ್ ಮಾಡಿ.',
    limited:
      'ಈಗ ಇಲ್ಲಿಂದ ಹಲವು ವಿನಂತಿಗಳು ಬಂದಿವೆ; ಒಂದು ನಿಮಿಷದಲ್ಲಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ ಅಥವಾ ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    failed: 'ಅದನ್ನು ಈಗ ಕಳುಹಿಸಲು ಆಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ, ಅಥವಾ ನಮಗೆ ಕರೆ ಮಾಡಿ.',
  },
});
