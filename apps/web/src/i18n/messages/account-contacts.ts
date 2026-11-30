// The account's phone and email, and changing them after a code on the current contact.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountContacts = defineCatalogue('accountContacts', {
  en: {
    title: 'Your phone and email',
    lede: 'Sign-in codes and messages go to these. To change one, confirm with a code sent to your current contact first.',
    listLabel: 'Your contacts',
    kindPhone: 'Phone',
    kindEmail: 'Email',
    primary: 'Main',
    unverified: 'Not confirmed',
    start: 'Change your phone or email',
    confirmSentTo: 'We sent a 6-digit code to {to}. Enter it to go on.',
    confirmSent: 'We sent a 6-digit code to your current phone or email. Enter it to go on.',
    code: 'Code',
    confirm: 'Confirm',
    newCode: 'Send a new code',
    notNow: 'Not now',
    changeLede:
      'Confirmed. For the next ten minutes you can add a phone or email, replace one, or remove one.',
    kind: 'What to add',
    value: 'New phone number or email address',
    replace: 'Replace the one I have of this kind',
    sendCode: 'Send a code to it',
    remove: 'Remove {contact}',
    verifyLede:
      'We sent a 6-digit code to the new phone or email. Enter it to add it to your account.',
    add: 'Add it',
  },
  hi: {
    title: 'आपका फ़ोन और ईमेल',
    lede: 'साइन-इन कोड और मैसेज इन्हीं पर आते हैं। किसी को बदलने के लिए, पहले अपने मौजूदा संपर्क पर भेजे गए कोड से पुष्टि करें।',
    listLabel: 'आपके संपर्क',
    kindPhone: 'फ़ोन',
    kindEmail: 'ईमेल',
    primary: 'मुख्य',
    unverified: 'पुष्टि नहीं हुई',
    start: 'अपना फ़ोन या ईमेल बदलें',
    confirmSentTo: 'हमने {to} पर 6 अंकों का कोड भेजा है। आगे बढ़ने के लिए उसे डालें।',
    confirmSent:
      'हमने आपके मौजूदा फ़ोन या ईमेल पर 6 अंकों का कोड भेजा है। आगे बढ़ने के लिए उसे डालें।',
    code: 'कोड',
    confirm: 'पुष्टि करें',
    newCode: 'नया कोड भेजें',
    notNow: 'अभी नहीं',
    changeLede:
      'पुष्टि हो गई। अगले दस मिनट तक आप फ़ोन या ईमेल जोड़ सकते हैं, बदल सकते हैं, या हटा सकते हैं।',
    kind: 'क्या जोड़ना है',
    value: 'नया फ़ोन नंबर या ईमेल पता',
    replace: 'इस तरह का जो मेरे पास है उसे बदल दें',
    sendCode: 'उस पर कोड भेजें',
    remove: '{contact} हटाएँ',
    verifyLede:
      'हमने नए फ़ोन या ईमेल पर 6 अंकों का कोड भेजा है। उसे अपने खाते में जोड़ने के लिए कोड डालें।',
    add: 'जोड़ें',
  },
  kn: {
    title: 'ನಿಮ್ಮ ಫೋನ್ ಮತ್ತು ಇಮೇಲ್',
    lede: 'ಸೈನ್ ಇನ್ ಕೋಡ್‌ಗಳು ಮತ್ತು ಸಂದೇಶಗಳು ಇವುಗಳಿಗೆ ಬರುತ್ತವೆ. ಒಂದನ್ನು ಬದಲಿಸಲು, ಮೊದಲು ನಿಮ್ಮ ಈಗಿನ ಸಂಪರ್ಕಕ್ಕೆ ಕಳುಹಿಸಿದ ಕೋಡ್‌ನಿಂದ ಖಚಿತಪಡಿಸಿ.',
    listLabel: 'ನಿಮ್ಮ ಸಂಪರ್ಕಗಳು',
    kindPhone: 'ಫೋನ್',
    kindEmail: 'ಇಮೇಲ್',
    primary: 'ಮುಖ್ಯ',
    unverified: 'ಖಚಿತವಾಗಿಲ್ಲ',
    start: 'ನಿಮ್ಮ ಫೋನ್ ಅಥವಾ ಇಮೇಲ್ ಬದಲಿಸಿ',
    confirmSentTo: 'ನಾವು {to} ಗೆ 6 ಅಂಕೆಗಳ ಕೋಡ್ ಕಳುಹಿಸಿದ್ದೇವೆ. ಮುಂದುವರಿಯಲು ಅದನ್ನು ನಮೂದಿಸಿ.',
    confirmSent:
      'ನಾವು ನಿಮ್ಮ ಈಗಿನ ಫೋನ್ ಅಥವಾ ಇಮೇಲ್‌ಗೆ 6 ಅಂಕೆಗಳ ಕೋಡ್ ಕಳುಹಿಸಿದ್ದೇವೆ. ಮುಂದುವರಿಯಲು ಅದನ್ನು ನಮೂದಿಸಿ.',
    code: 'ಕೋಡ್',
    confirm: 'ಖಚಿತಪಡಿಸಿ',
    newCode: 'ಹೊಸ ಕೋಡ್ ಕಳುಹಿಸಿ',
    notNow: 'ಈಗ ಬೇಡ',
    changeLede:
      'ಖಚಿತವಾಗಿದೆ. ಮುಂದಿನ ಹತ್ತು ನಿಮಿಷಗಳ ಕಾಲ ನೀವು ಫೋನ್ ಅಥವಾ ಇಮೇಲ್ ಸೇರಿಸಬಹುದು, ಬದಲಿಸಬಹುದು ಅಥವಾ ತೆಗೆದುಹಾಕಬಹುದು.',
    kind: 'ಏನನ್ನು ಸೇರಿಸಬೇಕು',
    value: 'ಹೊಸ ಫೋನ್ ಸಂಖ್ಯೆ ಅಥವಾ ಇಮೇಲ್ ವಿಳಾಸ',
    replace: 'ಈ ಬಗೆಯ ನನ್ನ ಈಗಿನದನ್ನು ಬದಲಿಸಿ',
    sendCode: 'ಅದಕ್ಕೆ ಕೋಡ್ ಕಳುಹಿಸಿ',
    remove: '{contact} ತೆಗೆದುಹಾಕಿ',
    verifyLede:
      'ನಾವು ಹೊಸ ಫೋನ್ ಅಥವಾ ಇಮೇಲ್‌ಗೆ 6 ಅಂಕೆಗಳ ಕೋಡ್ ಕಳುಹಿಸಿದ್ದೇವೆ. ಅದನ್ನು ನಿಮ್ಮ ಖಾತೆಗೆ ಸೇರಿಸಲು ಕೋಡ್ ನಮೂದಿಸಿ.',
    add: 'ಸೇರಿಸಿ',
  },
});
