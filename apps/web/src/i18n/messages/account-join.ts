// Joining a vendor's workspace (docs/design/vendor-workspaces.md §7, TV-02): who invited you, for
// what, and the site to choose. Hindi and Kannada: machine drafts for the owner's translator to
// review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountJoin = defineCatalogue('accountJoin', {
  en: {
    metaTitle: 'Join your project',
    eyebrow: 'Your project',
    title: '{vendor} invited you to your project',
    titleNoName: 'Your vendor invited you to your project',
    lede: 'Join to see quotes, accept one, sign the contract, approve each stage, and keep the photos, documents and messages in one place. The project is yours.',
    work: 'The work',
    direct: 'You pay your vendor directly; nothing is paid on this site.',
    escrow: 'You pay each stage here; it is held until you approve the work.',
    notYours: 'This invitation is for {hint}. Sign out and sign in with that {kind} to join.',
    site: 'Where is the work?',
    noAddresses: 'Add the site’s address first.',
    addAddress: 'Add an address',
    join: 'Join the project',
    ended: 'This invitation has ended or was already used. Ask your vendor for a new link.',
    phone: 'phone number',
    email: 'email',
  },
  hi: {
    metaTitle: 'अपने प्रोजेक्ट से जुड़ें',
    eyebrow: 'आपका प्रोजेक्ट',
    title: '{vendor} ने आपको आपके प्रोजेक्ट में आमंत्रित किया है',
    titleNoName: 'आपके वेंडर ने आपको आपके प्रोजेक्ट में आमंत्रित किया है',
    lede: 'जुड़कर कोटेशन देखें, एक स्वीकार करें, अनुबंध पर हस्ताक्षर करें, हर चरण को मंज़ूरी दें, और फ़ोटो, दस्तावेज़ और संदेश एक ही जगह रखें। प्रोजेक्ट आपका है।',
    work: 'काम',
    direct: 'आप अपने वेंडर को सीधे भुगतान करते हैं; इस साइट पर कुछ भुगतान नहीं होता।',
    escrow: 'आप हर चरण का भुगतान यहाँ करते हैं; काम मंज़ूर करने तक वह रोका रहता है।',
    notYours:
      'यह आमंत्रण {hint} के लिए है। जुड़ने के लिए साइन आउट करके उसी {kind} से साइन इन करें।',
    site: 'काम कहाँ है?',
    noAddresses: 'पहले साइट का पता जोड़ें।',
    addAddress: 'पता जोड़ें',
    join: 'प्रोजेक्ट से जुड़ें',
    ended:
      'यह आमंत्रण समाप्त हो गया है या पहले ही इस्तेमाल हो चुका है। अपने वेंडर से नया लिंक माँगें।',
    phone: 'फ़ोन नंबर',
    email: 'ईमेल',
  },
  kn: {
    metaTitle: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಸೇರಿ',
    eyebrow: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್',
    title: '{vendor} ನಿಮ್ಮನ್ನು ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಆಹ್ವಾನಿಸಿದ್ದಾರೆ',
    titleNoName: 'ನಿಮ್ಮ ವೆಂಡರ್ ನಿಮ್ಮನ್ನು ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಆಹ್ವಾನಿಸಿದ್ದಾರೆ',
    lede: 'ಸೇರಿ ಕೊಟೇಶನ್‌ಗಳನ್ನು ನೋಡಿ, ಒಂದನ್ನು ಒಪ್ಪಿಕೊಳ್ಳಿ, ಒಪ್ಪಂದಕ್ಕೆ ಸಹಿ ಮಾಡಿ, ಪ್ರತಿ ಹಂತವನ್ನು ಅನುಮೋದಿಸಿ, ಮತ್ತು ಫೋಟೋಗಳು, ದಾಖಲೆಗಳು ಮತ್ತು ಸಂದೇಶಗಳನ್ನು ಒಂದೇ ಕಡೆ ಇಡಿ. ಪ್ರಾಜೆಕ್ಟ್ ನಿಮ್ಮದು.',
    work: 'ಕೆಲಸ',
    direct: 'ನೀವು ನಿಮ್ಮ ವೆಂಡರ್‌ಗೆ ನೇರವಾಗಿ ಪಾವತಿಸುತ್ತೀರಿ; ಈ ಸೈಟ್‌ನಲ್ಲಿ ಏನೂ ಪಾವತಿಯಾಗುವುದಿಲ್ಲ.',
    escrow: 'ನೀವು ಪ್ರತಿ ಹಂತಕ್ಕೆ ಇಲ್ಲಿ ಪಾವತಿಸುತ್ತೀರಿ; ಕೆಲಸ ಅನುಮೋದಿಸುವವರೆಗೆ ಅದನ್ನು ಹಿಡಿದಿಡಲಾಗುತ್ತದೆ.',
    notYours: 'ಈ ಆಹ್ವಾನ {hint} ಗೆ. ಸೇರಲು ಸೈನ್ ಔಟ್ ಮಾಡಿ ಆ {kind} ಮೂಲಕ ಸೈನ್ ಇನ್ ಮಾಡಿ.',
    site: 'ಕೆಲಸ ಎಲ್ಲಿ?',
    noAddresses: 'ಮೊದಲು ಸೈಟ್‌ನ ವಿಳಾಸ ಸೇರಿಸಿ.',
    addAddress: 'ವಿಳಾಸ ಸೇರಿಸಿ',
    join: 'ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಸೇರಿ',
    ended: 'ಈ ಆಹ್ವಾನ ಮುಗಿದಿದೆ ಅಥವಾ ಈಗಾಗಲೇ ಬಳಸಲಾಗಿದೆ. ನಿಮ್ಮ ವೆಂಡರ್‌ನಿಂದ ಹೊಸ ಲಿಂಕ್ ಕೇಳಿ.',
    phone: 'ಫೋನ್ ಸಂಖ್ಯೆ',
    email: 'ಇಮೇಲ್',
  },
});
