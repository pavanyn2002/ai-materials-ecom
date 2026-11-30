// The words inside @brand/ui's shared components (camera, install prompt, push switch, device
// list, the AI-draft note), passed to them as `text`. The keys are the components' own.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const uiCamera = defineCatalogue('uiCamera', {
  en: {
    region: 'Camera',
    viewfinder: 'Viewfinder',
    take: 'Take photo',
    done: 'Done',
    aim: 'Point the camera and take a photo.',
    taken: '{n} taken',
    unavailable: 'The camera cannot open here.',
    fallback: 'Use the phone’s camera app instead',
  },
  hi: {
    region: 'कैमरा',
    viewfinder: 'व्यूफ़ाइंडर',
    take: 'फ़ोटो लें',
    done: 'हो गया',
    aim: 'कैमरा सामने करें और फ़ोटो लें।',
    taken: '{n} ली गईं',
    unavailable: 'कैमरा यहाँ नहीं खुल सकता।',
    fallback: 'इसके बजाय फ़ोन का कैमरा ऐप इस्तेमाल करें',
  },
  kn: {
    region: 'ಕ್ಯಾಮೆರಾ',
    viewfinder: 'ವ್ಯೂಫೈಂಡರ್',
    take: 'ಫೋಟೋ ತೆಗೆಯಿರಿ',
    done: 'ಆಯಿತು',
    aim: 'ಕ್ಯಾಮೆರಾವನ್ನು ವಸ್ತುವಿನತ್ತ ಹಿಡಿದು ಫೋಟೋ ತೆಗೆಯಿರಿ.',
    taken: '{n} ತೆಗೆಯಲಾಗಿದೆ',
    unavailable: 'ಕ್ಯಾಮೆರಾ ಇಲ್ಲಿ ತೆರೆಯುವುದಿಲ್ಲ.',
    fallback: 'ಬದಲಿಗೆ ಫೋನಿನ ಕ್ಯಾಮೆರಾ ಆ್ಯಪ್ ಬಳಸಿ',
  },
});

export const uiInstall = defineCatalogue('uiInstall', {
  en: {
    label: 'Install {appName}',
    ios: 'Add {appName} to your Home Screen: tap Share, then Add to Home Screen. It opens like an app and can send you notifications.',
    offer:
      'Install {appName} on this device: it opens like an app, works on a weak signal and can send you notifications.',
    install: 'Install',
    notNow: 'Not now',
  },
  hi: {
    label: '{appName} इंस्टॉल करें',
    ios: '{appName} को अपनी होम स्क्रीन पर जोड़ें: Share दबाएँ, फिर Add to Home Screen। यह ऐप की तरह खुलता है और आपको सूचनाएँ भेज सकता है।',
    offer:
      'इस डिवाइस पर {appName} इंस्टॉल करें: यह ऐप की तरह खुलता है, कमज़ोर सिग्नल पर भी चलता है और आपको सूचनाएँ भेज सकता है।',
    install: 'इंस्टॉल करें',
    notNow: 'अभी नहीं',
  },
  kn: {
    label: '{appName} ಇನ್‌ಸ್ಟಾಲ್ ಮಾಡಿ',
    ios: '{appName} ಅನ್ನು ನಿಮ್ಮ ಹೋಮ್ ಸ್ಕ್ರೀನ್‌ಗೆ ಸೇರಿಸಿ: Share ಒತ್ತಿ, ನಂತರ Add to Home Screen. ಇದು ಆ್ಯಪ್‌ನಂತೆ ತೆರೆಯುತ್ತದೆ ಮತ್ತು ನಿಮಗೆ ಸೂಚನೆಗಳನ್ನು ಕಳುಹಿಸಬಹುದು.',
    offer:
      'ಈ ಸಾಧನದಲ್ಲಿ {appName} ಇನ್‌ಸ್ಟಾಲ್ ಮಾಡಿ: ಇದು ಆ್ಯಪ್‌ನಂತೆ ತೆರೆಯುತ್ತದೆ, ದುರ್ಬಲ ಸಿಗ್ನಲ್‌ನಲ್ಲೂ ಕೆಲಸ ಮಾಡುತ್ತದೆ ಮತ್ತು ನಿಮಗೆ ಸೂಚನೆಗಳನ್ನು ಕಳುಹಿಸಬಹುದು.',
    install: 'ಇನ್‌ಸ್ಟಾಲ್ ಮಾಡಿ',
    notNow: 'ಈಗ ಬೇಡ',
  },
});

export const uiPush = defineCatalogue('uiPush', {
  en: {
    unsupported: 'This browser cannot show notifications.',
    installFirst:
      'On iPhone, notifications come to the installed app: tap Share, then Add to Home Screen, and open {appName} from there.',
    blocked:
      'Notifications are blocked for this site. Allow them in your browser’s settings, then come back.',
    on: 'This device gets notifications.',
    off: 'This device does not get notifications.',
    failed: 'That did not work. Check your signal and try again.',
    checking: 'Checking this device…',
    turnOn: 'Get notifications on this device',
    turnOff: 'Stop notifications on this device',
  },
  hi: {
    unsupported: 'यह ब्राउज़र सूचनाएँ नहीं दिखा सकता।',
    installFirst:
      'iPhone पर सूचनाएँ इंस्टॉल किए गए ऐप में आती हैं: Share दबाएँ, फिर Add to Home Screen, और वहाँ से {appName} खोलें।',
    blocked:
      'इस साइट के लिए सूचनाएँ बंद हैं। अपने ब्राउज़र की सेटिंग में इन्हें चालू करें, फिर वापस आएँ।',
    on: 'इस डिवाइस पर सूचनाएँ आती हैं।',
    off: 'इस डिवाइस पर सूचनाएँ नहीं आतीं।',
    failed: 'यह नहीं हो पाया। अपना सिग्नल देखें और फिर से कोशिश करें।',
    checking: 'यह डिवाइस जाँचा जा रहा है…',
    turnOn: 'इस डिवाइस पर सूचनाएँ पाएँ',
    turnOff: 'इस डिवाइस पर सूचनाएँ बंद करें',
  },
  kn: {
    unsupported: 'ಈ ಬ್ರೌಸರ್ ಸೂಚನೆಗಳನ್ನು ತೋರಿಸಲಾರದು.',
    installFirst:
      'iPhone ನಲ್ಲಿ ಸೂಚನೆಗಳು ಇನ್‌ಸ್ಟಾಲ್ ಮಾಡಿದ ಆ್ಯಪ್‌ಗೆ ಬರುತ್ತವೆ: Share ಒತ್ತಿ, ನಂತರ Add to Home Screen, ಮತ್ತು ಅಲ್ಲಿಂದ {appName} ತೆರೆಯಿರಿ.',
    blocked:
      'ಈ ಸೈಟ್‌ಗೆ ಸೂಚನೆಗಳನ್ನು ತಡೆಯಲಾಗಿದೆ. ನಿಮ್ಮ ಬ್ರೌಸರ್ ಸೆಟ್ಟಿಂಗ್‌ಗಳಲ್ಲಿ ಅವುಗಳನ್ನು ಅನುಮತಿಸಿ, ನಂತರ ಹಿಂತಿರುಗಿ.',
    on: 'ಈ ಸಾಧನಕ್ಕೆ ಸೂಚನೆಗಳು ಬರುತ್ತವೆ.',
    off: 'ಈ ಸಾಧನಕ್ಕೆ ಸೂಚನೆಗಳು ಬರುವುದಿಲ್ಲ.',
    failed: 'ಅದು ಆಗಲಿಲ್ಲ. ನಿಮ್ಮ ಸಿಗ್ನಲ್ ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    checking: 'ಈ ಸಾಧನವನ್ನು ಪರಿಶೀಲಿಸಲಾಗುತ್ತಿದೆ…',
    turnOn: 'ಈ ಸಾಧನದಲ್ಲಿ ಸೂಚನೆಗಳನ್ನು ಪಡೆಯಿರಿ',
    turnOff: 'ಈ ಸಾಧನದಲ್ಲಿ ಸೂಚನೆಗಳನ್ನು ನಿಲ್ಲಿಸಿ',
  },
});

export const uiDevices = defineCatalogue('uiDevices', {
  en: {
    title: 'Devices that get notifications',
    empty: 'None yet. Turn notifications on above on each phone or computer you use.',
    browser: 'A browser',
    thisDevice: 'This device',
    lastNotified: 'Last notified {date}',
    never: 'Not notified yet',
    remove: 'Remove',
    removeLabel: 'Remove {name} ({app})',
  },
  hi: {
    title: 'जिन डिवाइस पर सूचनाएँ आती हैं',
    empty:
      'अभी कोई नहीं। आप जो भी फ़ोन या कंप्यूटर इस्तेमाल करते हैं, हर एक पर ऊपर सूचनाएँ चालू करें।',
    browser: 'एक ब्राउज़र',
    thisDevice: 'यह डिवाइस',
    lastNotified: 'आख़िरी सूचना {date}',
    never: 'अभी तक कोई सूचना नहीं',
    remove: 'हटाएँ',
    removeLabel: '{name} ({app}) हटाएँ',
  },
  kn: {
    title: 'ಸೂಚನೆಗಳು ಬರುವ ಸಾಧನಗಳು',
    empty:
      'ಇನ್ನೂ ಯಾವುದೂ ಇಲ್ಲ. ನೀವು ಬಳಸುವ ಪ್ರತಿ ಫೋನ್ ಅಥವಾ ಕಂಪ್ಯೂಟರ್‌ನಲ್ಲಿ ಮೇಲೆ ಸೂಚನೆಗಳನ್ನು ಆನ್ ಮಾಡಿ.',
    browser: 'ಒಂದು ಬ್ರೌಸರ್',
    thisDevice: 'ಈ ಸಾಧನ',
    lastNotified: 'ಕೊನೆಯ ಸೂಚನೆ {date}',
    never: 'ಇನ್ನೂ ಯಾವುದೇ ಸೂಚನೆ ಇಲ್ಲ',
    remove: 'ತೆಗೆದುಹಾಕಿ',
    removeLabel: '{name} ({app}) ತೆಗೆದುಹಾಕಿ',
  },
});

export const uiAiNote = defineCatalogue('uiAiNote', {
  en: {
    label: 'Drafted by AI.',
    check: 'Check it before you use it.',
  },
  hi: {
    label: 'AI द्वारा तैयार किया गया मसौदा।',
    check: 'इस्तेमाल करने से पहले इसे जाँच लें।',
  },
  kn: {
    label: 'AI ಸಿದ್ಧಪಡಿಸಿದ ಕರಡು.',
    check: 'ಬಳಸುವ ಮೊದಲು ಇದನ್ನು ಪರಿಶೀಲಿಸಿ.',
  },
});
