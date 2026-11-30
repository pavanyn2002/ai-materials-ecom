// Signed-in devices: every session of the account, signing out one or all the others.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountSecurity = defineCatalogue('accountSecurity', {
  en: {
    metaTitle: 'Signed-in devices',
    title: 'Signed-in devices',
    lede: 'Sign out a phone or computer you no longer use, or one you do not recognise.',
    device: 'Device',
    unknownDevice: 'Unknown device',
    deviceName: '{name}{current, select, yes { (this device)} other {}}',
    used: 'Signed in {issued}, last used {seen}.',
    signOutDevice: 'Sign out this device',
    signOutOthers: 'Sign out all other devices ({n})',
  },
  hi: {
    metaTitle: 'साइन-इन किए हुए डिवाइस',
    title: 'साइन-इन किए हुए डिवाइस',
    lede: 'ऐसे फ़ोन या कंप्यूटर से साइन आउट करें जिसे आप अब इस्तेमाल नहीं करते, या जिसे आप नहीं पहचानते।',
    device: 'डिवाइस',
    unknownDevice: 'अनजान डिवाइस',
    deviceName: '{name}{current, select, yes { (यह डिवाइस)} other {}}',
    used: '{issued} को साइन इन किया, आख़िरी बार {seen} को इस्तेमाल हुआ।',
    signOutDevice: 'इस डिवाइस से साइन आउट करें',
    signOutOthers: 'बाकी सभी डिवाइस से साइन आउट करें ({n})',
  },
  kn: {
    metaTitle: 'ಸೈನ್ ಇನ್ ಆಗಿರುವ ಸಾಧನಗಳು',
    title: 'ಸೈನ್ ಇನ್ ಆಗಿರುವ ಸಾಧನಗಳು',
    lede: 'ನೀವು ಇನ್ನು ಬಳಸದ, ಅಥವಾ ನಿಮಗೆ ಗುರುತು ಸಿಗದ ಫೋನ್ ಅಥವಾ ಕಂಪ್ಯೂಟರ್‌ನಿಂದ ಸೈನ್ ಔಟ್ ಮಾಡಿ.',
    device: 'ಸಾಧನ',
    unknownDevice: 'ಅಪರಿಚಿತ ಸಾಧನ',
    deviceName: '{name}{current, select, yes { (ಈ ಸಾಧನ)} other {}}',
    used: '{issued} ರಂದು ಸೈನ್ ಇನ್ ಆಗಿದೆ, ಕೊನೆಯ ಬಾರಿ {seen} ರಂದು ಬಳಸಲಾಗಿದೆ.',
    signOutDevice: 'ಈ ಸಾಧನದಿಂದ ಸೈನ್ ಔಟ್ ಮಾಡಿ',
    signOutOthers: 'ಉಳಿದ ಎಲ್ಲಾ ಸಾಧನಗಳಿಂದ ಸೈನ್ ಔಟ್ ಮಾಡಿ ({n})',
  },
});
