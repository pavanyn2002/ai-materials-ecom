// The customer's privacy page: the notice, consents, download and erasure, and confirming with a code.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountPrivacy = defineCatalogue('accountPrivacy', {
  en: {
    metaTitle: 'Your privacy',
    title: 'Your privacy',
    noticeTitle: 'The privacy notice',
    notice:
      '{agreed, select, yes {You agreed to version {version} on {date}.} other {Our privacy notice explains what we keep about you and why.}} <link>Read the privacy notice</link>{changed, select, yes {, which has changed since.} other {.}}',
    marketingTitle: 'Offers and news',
    marketingOn:
      'You get offers and news from us. Messages about your projects, jobs and orders come either way.',
    marketingOnSince:
      'You get offers and news from us (since {date}). Messages about your projects, jobs and orders come either way.',
    marketingOff:
      'You get no offers or news from us. Messages about your projects, jobs and orders come either way.',
    marketingStop: 'Stop offers and news',
    marketingStart: 'Send me offers and news',
    analyticsTitle: 'Help us improve the shop',
    analyticsOn:
      'We count what you search for, view, compare and save in the shop, against your account id only: never the words you type or your PIN code.',
    analyticsOnSince:
      'We count what you search for, view, compare and save in the shop, against your account id only: never the words you type or your PIN code (since {date}).',
    analyticsOff:
      'We count nothing of what you do in the shop. Turn it on to help us see what customers look for; we count against your account id only, never the words you type or your PIN code.',
    analyticsStop: 'Stop counting',
    analyticsStart: 'Count what I do in the shop',
    styleTitle: 'Your style',
    styleOn:
      'Your boards and delivered orders help order collections for your style. Turn it off and only your quiz answers count.',
    styleOnSince:
      'Your boards and delivered orders help order collections for your style (since {date}). Turn it off and only your quiz answers count.',
    styleOff:
      'Only your style quiz answers order collections for you. Turn this on to let your boards and delivered orders count too.',
    seeStyle: 'See your style',
    styleStop: 'Stop using my boards and orders',
    styleStart: 'Use my boards and orders',
    downloadTitle: 'Download your data',
    downloadZip: 'Download the zip',
    downloadFresh: 'Ask for a fresh copy',
    downloadMine: 'Download my data',
    eraseTitle: 'Erase your account',
    keepAccount: 'Keep my account',
    eraseExplain:
      'We delete your profile, phone numbers, email, addresses, boards and preferences, and remove your name from records others keep. Invoices and payment records stay for the 8 years tax law requires, without your contact details. You can cancel until the date we show you.',
    eraseMine: 'Erase my account',
    consentsTitle: 'What you agreed to',
    consentsNone: 'No consents are recorded yet.',
    grievanceTitle: 'Questions or a complaint',
    grievanceBody:
      'To correct something we hold, or for anything else about your data, <ask>ask us</ask>. For a formal complaint, write to our <officer>Grievance Officer</officer>, {name}, at <mail>{email}</mail>.',
    confirmTitle: 'Confirm it is you',
    confirmIncomplete: 'This link is incomplete. <link>Back to your privacy page</link>.',
    ledeExport:
      'We gather everything we hold about you into a zip file you can download for several days.',
    buttonExport: 'Confirm and download my data',
    ledeDownload:
      'Your download holds everything we hold about you, so we check it is you before handing it over.',
    buttonDownload: 'Confirm and download',
    ledeErasure:
      'Your account is erased after a cooling-off period, during which you can cancel. Once it has run it cannot be undone: your projects, orders and boards go with it.',
    buttonErasure: 'Confirm and erase my account',
    codeSentTo: 'Code sent to {to}',
    code: 'Code',
    understood:
      'I understand my account and personal data will be erased and cannot be brought back, except what the law makes you keep.',
    newCode: 'Send a new code',
    notNow: 'Not now',
  },
  hi: {
    metaTitle: 'आपकी निजता',
    title: 'आपकी निजता',
    noticeTitle: 'निजता सूचना',
    notice:
      '{agreed, select, yes {आपने {date} को संस्करण {version} पर सहमति दी थी।} other {हमारी निजता सूचना बताती है कि हम आपके बारे में क्या रखते हैं और क्यों।}} <link>निजता सूचना पढ़ें</link>{changed, select, yes {, जो तब से बदल गई है।} other {।}}',
    marketingTitle: 'ऑफ़र और खबरें',
    marketingOn:
      'आपको हमसे ऑफ़र और खबरें मिलती हैं। आपके प्रोजेक्ट, काम और ऑर्डर से जुड़े संदेश हर हाल में आते हैं।',
    marketingOnSince:
      'आपको हमसे ऑफ़र और खबरें मिलती हैं ({date} से)। आपके प्रोजेक्ट, काम और ऑर्डर से जुड़े संदेश हर हाल में आते हैं।',
    marketingOff:
      'आपको हमसे कोई ऑफ़र या खबर नहीं मिलती। आपके प्रोजेक्ट, काम और ऑर्डर से जुड़े संदेश हर हाल में आते हैं।',
    marketingStop: 'ऑफ़र और खबरें बंद करें',
    marketingStart: 'मुझे ऑफ़र और खबरें भेजें',
    analyticsTitle: 'दुकान को बेहतर बनाने में हमारी मदद करें',
    analyticsOn:
      'आप दुकान में जो खोजते, देखते, तुलना करते और सेव करते हैं, उसे हम सिर्फ़ आपकी अकाउंट id के साथ गिनते हैं: आपके टाइप किए शब्द या आपका PIN कोड कभी नहीं।',
    analyticsOnSince:
      'आप दुकान में जो खोजते, देखते, तुलना करते और सेव करते हैं, उसे हम सिर्फ़ आपकी अकाउंट id के साथ गिनते हैं: आपके टाइप किए शब्द या आपका PIN कोड कभी नहीं ({date} से)।',
    analyticsOff:
      'दुकान में आप जो करते हैं, उसमें से हम कुछ नहीं गिनते। इसे चालू करें ताकि हम देख सकें कि ग्राहक क्या खोजते हैं; हम सिर्फ़ आपकी अकाउंट id के साथ गिनते हैं, आपके टाइप किए शब्द या आपका PIN कोड कभी नहीं।',
    analyticsStop: 'गिनती बंद करें',
    analyticsStart: 'दुकान में मेरी गतिविधि गिनें',
    styleTitle: 'आपकी स्टाइल',
    styleOn:
      'आपके बोर्ड और डिलीवर हुए ऑर्डर आपकी स्टाइल के हिसाब से कलेक्शन क्रम में लगाने में मदद करते हैं। इसे बंद करें तो सिर्फ़ आपके क्विज़ के जवाब गिने जाएँगे।',
    styleOnSince:
      'आपके बोर्ड और डिलीवर हुए ऑर्डर आपकी स्टाइल के हिसाब से कलेक्शन क्रम में लगाने में मदद करते हैं ({date} से)। इसे बंद करें तो सिर्फ़ आपके क्विज़ के जवाब गिने जाएँगे।',
    styleOff:
      'सिर्फ़ आपके स्टाइल क्विज़ के जवाब आपके लिए कलेक्शन क्रम में लगाते हैं। इसे चालू करें ताकि आपके बोर्ड और डिलीवर हुए ऑर्डर भी गिने जाएँ।',
    seeStyle: 'अपनी स्टाइल देखें',
    styleStop: 'मेरे बोर्ड और ऑर्डर का इस्तेमाल बंद करें',
    styleStart: 'मेरे बोर्ड और ऑर्डर इस्तेमाल करें',
    downloadTitle: 'अपना डेटा डाउनलोड करें',
    downloadZip: 'zip डाउनलोड करें',
    downloadFresh: 'नई कॉपी माँगें',
    downloadMine: 'मेरा डेटा डाउनलोड करें',
    eraseTitle: 'अपना अकाउंट मिटाएँ',
    keepAccount: 'मेरा अकाउंट रखें',
    eraseExplain:
      'हम आपकी प्रोफ़ाइल, फ़ोन नंबर, ईमेल, पते, बोर्ड और पसंद मिटा देते हैं, और दूसरों के रखे रिकॉर्ड से आपका नाम हटा देते हैं। इनवॉइस और भुगतान के रिकॉर्ड टैक्स कानून के अनुसार 8 साल तक रहते हैं, आपकी संपर्क जानकारी के बिना। हम जो तारीख दिखाते हैं, उस तक आप रद्द कर सकते हैं।',
    eraseMine: 'मेरा अकाउंट मिटाएँ',
    consentsTitle: 'आपने किस पर सहमति दी',
    consentsNone: 'अभी तक कोई सहमति दर्ज नहीं है।',
    grievanceTitle: 'सवाल या शिकायत',
    grievanceBody:
      'हमारे पास रखी कोई जानकारी ठीक करवाने, या अपने डेटा से जुड़ी किसी और बात के लिए, <ask>हमसे पूछें</ask>। औपचारिक शिकायत के लिए हमारे <officer>शिकायत अधिकारी</officer>, {name}, को <mail>{email}</mail> पर लिखें।',
    confirmTitle: 'पुष्टि करें कि यह आप ही हैं',
    confirmIncomplete: 'यह लिंक अधूरा है। <link>अपने निजता पेज पर वापस जाएँ</link>।',
    ledeExport:
      'हम आपके बारे में रखी हर जानकारी एक zip फ़ाइल में इकट्ठा करते हैं, जिसे आप कई दिनों तक डाउनलोड कर सकते हैं।',
    buttonExport: 'पुष्टि करें और मेरा डेटा डाउनलोड करें',
    ledeDownload:
      'आपके डाउनलोड में आपके बारे में हमारी रखी हर जानकारी है, इसलिए देने से पहले हम जाँचते हैं कि यह आप ही हैं।',
    buttonDownload: 'पुष्टि करें और डाउनलोड करें',
    ledeErasure:
      'आपका अकाउंट एक सोचने की अवधि के बाद मिटाया जाता है, जिसके दौरान आप रद्द कर सकते हैं। एक बार हो जाने पर इसे वापस नहीं लाया जा सकता: आपके प्रोजेक्ट, ऑर्डर और बोर्ड भी साथ चले जाते हैं।',
    buttonErasure: 'पुष्टि करें और मेरा अकाउंट मिटाएँ',
    codeSentTo: '{to} पर भेजा गया कोड',
    code: 'कोड',
    understood:
      'मैं समझता/समझती हूँ कि मेरा अकाउंट और निजी डेटा मिटा दिया जाएगा और वापस नहीं लाया जा सकेगा, सिवाय उसके जो कानून के अनुसार रखना ज़रूरी है।',
    newCode: 'नया कोड भेजें',
    notNow: 'अभी नहीं',
  },
  kn: {
    metaTitle: 'ನಿಮ್ಮ ಗೌಪ್ಯತೆ',
    title: 'ನಿಮ್ಮ ಗೌಪ್ಯತೆ',
    noticeTitle: 'ಗೌಪ್ಯತಾ ಸೂಚನೆ',
    notice:
      '{agreed, select, yes {ನೀವು {date} ರಂದು ಆವೃತ್ತಿ {version} ಗೆ ಒಪ್ಪಿಗೆ ನೀಡಿದ್ದೀರಿ.} other {ನಿಮ್ಮ ಬಗ್ಗೆ ನಾವು ಏನನ್ನು ಇಟ್ಟುಕೊಳ್ಳುತ್ತೇವೆ ಮತ್ತು ಏಕೆ ಎಂದು ನಮ್ಮ ಗೌಪ್ಯತಾ ಸೂಚನೆ ವಿವರಿಸುತ್ತದೆ.}} <link>ಗೌಪ್ಯತಾ ಸೂಚನೆ ಓದಿ</link>{changed, select, yes {, ಅದು ಅಂದಿನಿಂದ ಬದಲಾಗಿದೆ.} other {.}}',
    marketingTitle: 'ಆಫರ್‌ಗಳು ಮತ್ತು ಸುದ್ದಿ',
    marketingOn:
      'ನಿಮಗೆ ನಮ್ಮಿಂದ ಆಫರ್‌ಗಳು ಮತ್ತು ಸುದ್ದಿ ಬರುತ್ತವೆ. ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗಳು, ಕೆಲಸಗಳು ಮತ್ತು ಆರ್ಡರ್‌ಗಳ ಕುರಿತ ಸಂದೇಶಗಳು ಹೇಗಿದ್ದರೂ ಬರುತ್ತವೆ.',
    marketingOnSince:
      'ನಿಮಗೆ ನಮ್ಮಿಂದ ಆಫರ್‌ಗಳು ಮತ್ತು ಸುದ್ದಿ ಬರುತ್ತವೆ ({date} ರಿಂದ). ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗಳು, ಕೆಲಸಗಳು ಮತ್ತು ಆರ್ಡರ್‌ಗಳ ಕುರಿತ ಸಂದೇಶಗಳು ಹೇಗಿದ್ದರೂ ಬರುತ್ತವೆ.',
    marketingOff:
      'ನಿಮಗೆ ನಮ್ಮಿಂದ ಯಾವುದೇ ಆಫರ್ ಅಥವಾ ಸುದ್ದಿ ಬರುವುದಿಲ್ಲ. ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗಳು, ಕೆಲಸಗಳು ಮತ್ತು ಆರ್ಡರ್‌ಗಳ ಕುರಿತ ಸಂದೇಶಗಳು ಹೇಗಿದ್ದರೂ ಬರುತ್ತವೆ.',
    marketingStop: 'ಆಫರ್‌ಗಳು ಮತ್ತು ಸುದ್ದಿ ನಿಲ್ಲಿಸಿ',
    marketingStart: 'ನನಗೆ ಆಫರ್‌ಗಳು ಮತ್ತು ಸುದ್ದಿ ಕಳುಹಿಸಿ',
    analyticsTitle: 'ಅಂಗಡಿಯನ್ನು ಉತ್ತಮಗೊಳಿಸಲು ನಮಗೆ ಸಹಾಯ ಮಾಡಿ',
    analyticsOn:
      'ನೀವು ಅಂಗಡಿಯಲ್ಲಿ ಹುಡುಕುವುದು, ನೋಡುವುದು, ಹೋಲಿಸುವುದು ಮತ್ತು ಉಳಿಸುವುದನ್ನು ನಾವು ನಿಮ್ಮ ಖಾತೆ id ಜೊತೆ ಮಾತ್ರ ಎಣಿಸುತ್ತೇವೆ: ನೀವು ಟೈಪ್ ಮಾಡುವ ಪದಗಳನ್ನು ಅಥವಾ ನಿಮ್ಮ PIN ಕೋಡ್ ಅನ್ನು ಎಂದಿಗೂ ಅಲ್ಲ.',
    analyticsOnSince:
      'ನೀವು ಅಂಗಡಿಯಲ್ಲಿ ಹುಡುಕುವುದು, ನೋಡುವುದು, ಹೋಲಿಸುವುದು ಮತ್ತು ಉಳಿಸುವುದನ್ನು ನಾವು ನಿಮ್ಮ ಖಾತೆ id ಜೊತೆ ಮಾತ್ರ ಎಣಿಸುತ್ತೇವೆ: ನೀವು ಟೈಪ್ ಮಾಡುವ ಪದಗಳನ್ನು ಅಥವಾ ನಿಮ್ಮ PIN ಕೋಡ್ ಅನ್ನು ಎಂದಿಗೂ ಅಲ್ಲ ({date} ರಿಂದ).',
    analyticsOff:
      'ಅಂಗಡಿಯಲ್ಲಿ ನೀವು ಮಾಡುವ ಯಾವುದನ್ನೂ ನಾವು ಎಣಿಸುವುದಿಲ್ಲ. ಗ್ರಾಹಕರು ಏನನ್ನು ಹುಡುಕುತ್ತಾರೆ ಎಂದು ನೋಡಲು ನಮಗೆ ಸಹಾಯ ಮಾಡಲು ಇದನ್ನು ಆನ್ ಮಾಡಿ; ನಾವು ನಿಮ್ಮ ಖಾತೆ id ಜೊತೆ ಮಾತ್ರ ಎಣಿಸುತ್ತೇವೆ, ನೀವು ಟೈಪ್ ಮಾಡುವ ಪದಗಳನ್ನು ಅಥವಾ ನಿಮ್ಮ PIN ಕೋಡ್ ಅನ್ನು ಎಂದಿಗೂ ಅಲ್ಲ.',
    analyticsStop: 'ಎಣಿಕೆ ನಿಲ್ಲಿಸಿ',
    analyticsStart: 'ಅಂಗಡಿಯಲ್ಲಿ ನಾನು ಮಾಡುವುದನ್ನು ಎಣಿಸಿ',
    styleTitle: 'ನಿಮ್ಮ ಶೈಲಿ',
    styleOn:
      'ನಿಮ್ಮ ಬೋರ್ಡ್‌ಗಳು ಮತ್ತು ಡೆಲಿವರಿಯಾದ ಆರ್ಡರ್‌ಗಳು ನಿಮ್ಮ ಶೈಲಿಗೆ ತಕ್ಕಂತೆ ಕಲೆಕ್ಷನ್‌ಗಳನ್ನು ಕ್ರಮಗೊಳಿಸಲು ಸಹಾಯ ಮಾಡುತ್ತವೆ. ಇದನ್ನು ಆಫ್ ಮಾಡಿದರೆ ನಿಮ್ಮ ಕ್ವಿಜ್ ಉತ್ತರಗಳು ಮಾತ್ರ ಎಣಿಕೆಯಾಗುತ್ತವೆ.',
    styleOnSince:
      'ನಿಮ್ಮ ಬೋರ್ಡ್‌ಗಳು ಮತ್ತು ಡೆಲಿವರಿಯಾದ ಆರ್ಡರ್‌ಗಳು ನಿಮ್ಮ ಶೈಲಿಗೆ ತಕ್ಕಂತೆ ಕಲೆಕ್ಷನ್‌ಗಳನ್ನು ಕ್ರಮಗೊಳಿಸಲು ಸಹಾಯ ಮಾಡುತ್ತವೆ ({date} ರಿಂದ). ಇದನ್ನು ಆಫ್ ಮಾಡಿದರೆ ನಿಮ್ಮ ಕ್ವಿಜ್ ಉತ್ತರಗಳು ಮಾತ್ರ ಎಣಿಕೆಯಾಗುತ್ತವೆ.',
    styleOff:
      'ನಿಮ್ಮ ಶೈಲಿ ಕ್ವಿಜ್ ಉತ್ತರಗಳು ಮಾತ್ರ ನಿಮಗಾಗಿ ಕಲೆಕ್ಷನ್‌ಗಳನ್ನು ಕ್ರಮಗೊಳಿಸುತ್ತವೆ. ನಿಮ್ಮ ಬೋರ್ಡ್‌ಗಳು ಮತ್ತು ಡೆಲಿವರಿಯಾದ ಆರ್ಡರ್‌ಗಳೂ ಎಣಿಕೆಯಾಗಲು ಇದನ್ನು ಆನ್ ಮಾಡಿ.',
    seeStyle: 'ನಿಮ್ಮ ಶೈಲಿ ನೋಡಿ',
    styleStop: 'ನನ್ನ ಬೋರ್ಡ್‌ಗಳು ಮತ್ತು ಆರ್ಡರ್‌ಗಳ ಬಳಕೆ ನಿಲ್ಲಿಸಿ',
    styleStart: 'ನನ್ನ ಬೋರ್ಡ್‌ಗಳು ಮತ್ತು ಆರ್ಡರ್‌ಗಳನ್ನು ಬಳಸಿ',
    downloadTitle: 'ನಿಮ್ಮ ಡೇಟಾ ಡೌನ್‌ಲೋಡ್ ಮಾಡಿ',
    downloadZip: 'zip ಡೌನ್‌ಲೋಡ್ ಮಾಡಿ',
    downloadFresh: 'ಹೊಸ ಪ್ರತಿ ಕೇಳಿ',
    downloadMine: 'ನನ್ನ ಡೇಟಾ ಡೌನ್‌ಲೋಡ್ ಮಾಡಿ',
    eraseTitle: 'ನಿಮ್ಮ ಖಾತೆ ಅಳಿಸಿ',
    keepAccount: 'ನನ್ನ ಖಾತೆ ಉಳಿಸಿಕೊಳ್ಳಿ',
    eraseExplain:
      'ನಾವು ನಿಮ್ಮ ಪ್ರೊಫೈಲ್, ಫೋನ್ ಸಂಖ್ಯೆಗಳು, ಇಮೇಲ್, ವಿಳಾಸಗಳು, ಬೋರ್ಡ್‌ಗಳು ಮತ್ತು ಆದ್ಯತೆಗಳನ್ನು ಅಳಿಸುತ್ತೇವೆ, ಮತ್ತು ಇತರರು ಇಟ್ಟುಕೊಳ್ಳುವ ದಾಖಲೆಗಳಿಂದ ನಿಮ್ಮ ಹೆಸರನ್ನು ತೆಗೆದುಹಾಕುತ್ತೇವೆ. ಇನ್‌ವಾಯ್ಸ್‌ಗಳು ಮತ್ತು ಪಾವತಿ ದಾಖಲೆಗಳು ತೆರಿಗೆ ಕಾನೂನು ಕೇಳುವ 8 ವರ್ಷಗಳವರೆಗೆ ನಿಮ್ಮ ಸಂಪರ್ಕ ವಿವರಗಳಿಲ್ಲದೆ ಉಳಿಯುತ್ತವೆ. ನಾವು ತೋರಿಸುವ ದಿನಾಂಕದವರೆಗೆ ನೀವು ರದ್ದುಗೊಳಿಸಬಹುದು.',
    eraseMine: 'ನನ್ನ ಖಾತೆ ಅಳಿಸಿ',
    consentsTitle: 'ನೀವು ಒಪ್ಪಿದ್ದು',
    consentsNone: 'ಇನ್ನೂ ಯಾವುದೇ ಒಪ್ಪಿಗೆ ದಾಖಲಾಗಿಲ್ಲ.',
    grievanceTitle: 'ಪ್ರಶ್ನೆಗಳು ಅಥವಾ ದೂರು',
    grievanceBody:
      'ನಾವು ಇಟ್ಟುಕೊಂಡಿರುವ ಏನನ್ನಾದರೂ ಸರಿಪಡಿಸಲು, ಅಥವಾ ನಿಮ್ಮ ಡೇಟಾ ಕುರಿತ ಬೇರೆ ಯಾವುದಕ್ಕೂ, <ask>ನಮ್ಮನ್ನು ಕೇಳಿ</ask>. ಔಪಚಾರಿಕ ದೂರಿಗಾಗಿ ನಮ್ಮ <officer>ಕುಂದುಕೊರತೆ ಅಧಿಕಾರಿ</officer> {name} ಅವರಿಗೆ <mail>{email}</mail> ನಲ್ಲಿ ಬರೆಯಿರಿ.',
    confirmTitle: 'ಇದು ನೀವೇ ಎಂದು ದೃಢಪಡಿಸಿ',
    confirmIncomplete: 'ಈ ಲಿಂಕ್ ಅಪೂರ್ಣವಾಗಿದೆ. <link>ನಿಮ್ಮ ಗೌಪ್ಯತೆ ಪುಟಕ್ಕೆ ಹಿಂತಿರುಗಿ</link>.',
    ledeExport:
      'ನಿಮ್ಮ ಬಗ್ಗೆ ನಾವು ಇಟ್ಟುಕೊಂಡಿರುವ ಎಲ್ಲವನ್ನೂ ಒಂದು zip ಫೈಲ್‌ನಲ್ಲಿ ಸೇರಿಸುತ್ತೇವೆ, ಅದನ್ನು ನೀವು ಕೆಲವು ದಿನಗಳವರೆಗೆ ಡೌನ್‌ಲೋಡ್ ಮಾಡಬಹುದು.',
    buttonExport: 'ದೃಢಪಡಿಸಿ ಮತ್ತು ನನ್ನ ಡೇಟಾ ಡೌನ್‌ಲೋಡ್ ಮಾಡಿ',
    ledeDownload:
      'ನಿಮ್ಮ ಡೌನ್‌ಲೋಡ್‌ನಲ್ಲಿ ನಿಮ್ಮ ಬಗ್ಗೆ ನಾವು ಇಟ್ಟುಕೊಂಡಿರುವ ಎಲ್ಲವೂ ಇದೆ, ಹಾಗಾಗಿ ಕೊಡುವ ಮೊದಲು ಇದು ನೀವೇ ಎಂದು ನಾವು ಪರಿಶೀಲಿಸುತ್ತೇವೆ.',
    buttonDownload: 'ದೃಢಪಡಿಸಿ ಮತ್ತು ಡೌನ್‌ಲೋಡ್ ಮಾಡಿ',
    ledeErasure:
      'ಯೋಚಿಸುವ ಅವಧಿಯ ನಂತರ ನಿಮ್ಮ ಖಾತೆ ಅಳಿಸಲಾಗುತ್ತದೆ, ಆ ಅವಧಿಯಲ್ಲಿ ನೀವು ರದ್ದುಗೊಳಿಸಬಹುದು. ಒಮ್ಮೆ ಅಳಿಸಿದ ನಂತರ ಅದನ್ನು ಮರಳಿ ತರಲಾಗದು: ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗಳು, ಆರ್ಡರ್‌ಗಳು ಮತ್ತು ಬೋರ್ಡ್‌ಗಳೂ ಅದರೊಂದಿಗೆ ಹೋಗುತ್ತವೆ.',
    buttonErasure: 'ದೃಢಪಡಿಸಿ ಮತ್ತು ನನ್ನ ಖಾತೆ ಅಳಿಸಿ',
    codeSentTo: '{to} ಗೆ ಕಳುಹಿಸಿದ ಕೋಡ್',
    code: 'ಕೋಡ್',
    understood:
      'ನನ್ನ ಖಾತೆ ಮತ್ತು ವೈಯಕ್ತಿಕ ಡೇಟಾ ಅಳಿಸಲಾಗುತ್ತದೆ ಮತ್ತು ಮರಳಿ ತರಲಾಗದು ಎಂದು ನನಗೆ ಅರ್ಥವಾಗಿದೆ, ಕಾನೂನು ನಿಮ್ಮಿಂದ ಇಟ್ಟುಕೊಳ್ಳಲು ಕೇಳುವುದನ್ನು ಹೊರತುಪಡಿಸಿ.',
    newCode: 'ಹೊಸ ಕೋಡ್ ಕಳುಹಿಸಿ',
    notNow: 'ಈಗ ಬೇಡ',
  },
});
