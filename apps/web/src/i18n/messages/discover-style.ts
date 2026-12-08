// The style quiz, its result, the /style page and the account's style page.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const discoverStyle = defineCatalogue('discoverStyle', {
  en: {
    quizTitle: 'The style quiz',
    photoOf: 'Photo {n} of {total}',
    allPhotos: 'All {total} photos answered',
    liked: 'Liked.',
    passed: 'Passed.',
    photoOfAlt: 'Photo {n} of {total}: {alt}',
    allAnswered: 'All answered.',
    pass: 'Pass',
    like: 'Like',
    hint: 'Use the buttons or swipe the photo. Once you are in the quiz, ← passes and → likes.',
    likedCount: 'You liked {liked} of {total} rooms.',
    undo: 'Undo the last answer',
    saving: 'Saving…',
    finishNow: 'Finish now and see my style',
    seeStyle: 'See my style',
    noFavourite: 'No clear favourite yet',
    passedMost:
      'You passed on most rooms, so collections keep their usual order. <link>Take the quiz again</link> and like a few you could live in.',
    yourRooms: 'Your rooms',
    stylesBest: 'Styles, best first',
    roomsLiked: 'Rooms you liked most',
    metaTitle: 'Find your style',
    metaDescription:
      'Like or pass on room photos for two minutes, and see collections that suit you first.',
    yourStyle: 'Your style',
    eyebrow: 'Style quiz · about two minutes',
    lede: 'Like the rooms you could live in and pass on the rest. We put the collections that suit you first; nothing is hidden.',
    seeCollections: 'See collections in your order',
    takeAgain: 'Take the quiz again',
    accountLearning:
      'Your boards and delivered orders also shape it. <link>Manage your style</link>',
    accountAnswers:
      'Only your answers shape it. <privacy>Let your boards and orders count too</privacy>, or <manage>manage your style</manage>.',
    device:
      'From the quiz you took on this device before signing in; it is not with your account yet. <link>Keep it with your account</link>',
    guest:
      'Kept on this device only. <link>Sign in</link> to keep it with your account; it moves once, by itself.',
    noScript: 'The quiz needs JavaScript turned on in your browser.',
    closed: 'The style quiz is not open just now. <link>Browse materials</link>',
    closedServices: 'The style quiz is not open just now. <link>See our services</link>',
    accountIntro:
      'It puts the collections that suit you first on the home and category pages, and fills in the style of an interiors request for you to change. Nothing is hidden.',
    guestTitle: 'Quiz answers on this device',
    guestTaken: 'You took the quiz before signing in, on {date}.',
    keepAnswers: 'Keep your quiz answers',
    fromQuiz: 'From your quiz on {date}',
    noQuiz: 'No quiz taken yet',
    quizPrompt: 'Like or pass on room photos for two minutes and we learn what suits you.',
    learningYear: 'Your boards and delivered orders of the last year also shape it.',
    onlyQuiz: 'Only your quiz answers shape it. <link>Let your boards and orders count too</link>.',
    retake: 'Retake the quiz',
    take: 'Take the quiz',
    unavailableTitle: 'Your style is unavailable for a moment',
    unavailableText:
      'We could not read it just now; refresh the page shortly. You can still delete it.',
    deleteTitle: 'Delete your style profile',
    deleteText:
      'We delete your quiz answers and stop ordering collections for you. Your boards and orders stay as they are.',
    deleteButton: 'Delete my style profile',
  },
  hi: {
    quizTitle: 'स्टाइल क्विज़',
    photoOf: '{total} में से फ़ोटो {n}',
    allPhotos: 'सभी {total} फ़ोटो के जवाब दिए गए',
    liked: 'पसंद किया।',
    passed: 'छोड़ दिया।',
    photoOfAlt: '{total} में से फ़ोटो {n}: {alt}',
    allAnswered: 'सबके जवाब दे दिए।',
    pass: 'छोड़ें',
    like: 'पसंद',
    hint: 'बटन इस्तेमाल करें या फ़ोटो को स्वाइप करें। क्विज़ में होने पर, ← छोड़ता है और → पसंद करता है।',
    likedCount: 'आपने {total} में से {liked} कमरे पसंद किए।',
    undo: 'पिछला जवाब वापस लें',
    saving: 'सहेजा जा रहा है…',
    finishNow: 'अभी खत्म करें और मेरा स्टाइल देखें',
    seeStyle: 'मेरा स्टाइल देखें',
    noFavourite: 'अभी कोई साफ़ पसंद नहीं',
    passedMost:
      'आपने ज़्यादातर कमरे छोड़ दिए, इसलिए कलेक्शन अपने सामान्य क्रम में रहेंगे। <link>क्विज़ फिर से करें</link> और कुछ ऐसे कमरे पसंद करें जिनमें आप रह सकें।',
    yourRooms: 'आपके कमरे',
    stylesBest: 'स्टाइल, सबसे अच्छे पहले',
    roomsLiked: 'सबसे ज़्यादा पसंद किए गए कमरे',
    metaTitle: 'अपना स्टाइल खोजें',
    metaDescription:
      'दो मिनट तक कमरों की फ़ोटो पसंद करें या छोड़ें, और आपके लिए सही कलेक्शन पहले देखें।',
    yourStyle: 'आपका स्टाइल',
    eyebrow: 'स्टाइल क्विज़ · लगभग दो मिनट',
    lede: 'जिन कमरों में आप रह सकें उन्हें पसंद करें और बाकी को छोड़ दें। हम आपके लिए सही कलेक्शन पहले रखते हैं; कुछ भी छिपाया नहीं जाता।',
    seeCollections: 'अपने क्रम में कलेक्शन देखें',
    takeAgain: 'क्विज़ फिर से करें',
    accountLearning:
      'आपके बोर्ड और डिलीवर हुए ऑर्डर भी इसे तय करते हैं। <link>अपना स्टाइल संभालें</link>',
    accountAnswers:
      'सिर्फ़ आपके जवाब इसे तय करते हैं। <privacy>अपने बोर्ड और ऑर्डर भी गिनने दें</privacy>, या <manage>अपना स्टाइल संभालें</manage>।',
    device:
      'साइन इन करने से पहले इस डिवाइस पर दी गई क्विज़ से; यह अभी आपके खाते में नहीं है। <link>इसे अपने खाते में रखें</link>',
    guest:
      'सिर्फ़ इस डिवाइस पर रखा गया है। इसे अपने खाते में रखने के लिए <link>साइन इन करें</link>; यह एक बार, अपने आप चला जाता है।',
    noScript: 'क्विज़ के लिए आपके ब्राउज़र में JavaScript चालू होना चाहिए।',
    closed: 'स्टाइल क्विज़ अभी खुली नहीं है। <link>मटीरियल देखें</link>',
    closedServices: 'स्टाइल क्विज़ अभी खुली नहीं है। <link>हमारी सेवाएँ देखें</link>',
    accountIntro:
      'यह होम और कैटेगरी पेजों पर आपके लिए सही कलेक्शन पहले रखता है, और इंटीरियर्स अनुरोध का स्टाइल भर देता है जिसे आप बदल सकते हैं। कुछ भी छिपाया नहीं जाता।',
    guestTitle: 'इस डिवाइस पर क्विज़ के जवाब',
    guestTaken: 'आपने साइन इन करने से पहले, {date} को क्विज़ दी थी।',
    keepAnswers: 'अपने क्विज़ के जवाब रखें',
    fromQuiz: '{date} की आपकी क्विज़ से',
    noQuiz: 'अभी कोई क्विज़ नहीं दी गई',
    quizPrompt:
      'दो मिनट तक कमरों की फ़ोटो पसंद करें या छोड़ें, और हम जान लेंगे कि आपको क्या पसंद है।',
    learningYear: 'पिछले एक साल के आपके बोर्ड और डिलीवर हुए ऑर्डर भी इसे तय करते हैं।',
    onlyQuiz:
      'सिर्फ़ आपके क्विज़ के जवाब इसे तय करते हैं। <link>अपने बोर्ड और ऑर्डर भी गिनने दें</link>।',
    retake: 'क्विज़ दोबारा करें',
    take: 'क्विज़ करें',
    unavailableTitle: 'आपका स्टाइल कुछ देर के लिए उपलब्ध नहीं है',
    unavailableText:
      'हम अभी इसे पढ़ नहीं सके; थोड़ी देर में पेज रीफ़्रेश करें। आप इसे फिर भी हटा सकते हैं।',
    deleteTitle: 'अपनी स्टाइल प्रोफ़ाइल हटाएँ',
    deleteText:
      'हम आपके क्विज़ के जवाब हटा देंगे और आपके लिए कलेक्शन का क्रम बदलना बंद कर देंगे। आपके बोर्ड और ऑर्डर जैसे हैं वैसे रहेंगे।',
    deleteButton: 'मेरी स्टाइल प्रोफ़ाइल हटाएँ',
  },
  kn: {
    quizTitle: 'ಸ್ಟೈಲ್ ಕ್ವಿಜ್',
    photoOf: '{total} ರಲ್ಲಿ ಫೋಟೋ {n}',
    allPhotos: 'ಎಲ್ಲಾ {total} ಫೋಟೋಗಳಿಗೆ ಉತ್ತರಿಸಲಾಗಿದೆ',
    liked: 'ಇಷ್ಟಪಟ್ಟಿದ್ದೀರಿ.',
    passed: 'ಬಿಟ್ಟಿದ್ದೀರಿ.',
    photoOfAlt: '{total} ರಲ್ಲಿ ಫೋಟೋ {n}: {alt}',
    allAnswered: 'ಎಲ್ಲಕ್ಕೂ ಉತ್ತರಿಸಲಾಗಿದೆ.',
    pass: 'ಬಿಡಿ',
    like: 'ಇಷ್ಟ',
    hint: 'ಬಟನ್‌ಗಳನ್ನು ಬಳಸಿ ಅಥವಾ ಫೋಟೋವನ್ನು ಸ್ವೈಪ್ ಮಾಡಿ. ಕ್ವಿಜ್‌ನಲ್ಲಿರುವಾಗ, ← ಬಿಡುತ್ತದೆ ಮತ್ತು → ಇಷ್ಟಪಡುತ್ತದೆ.',
    likedCount: 'ನೀವು {total} ರಲ್ಲಿ {liked} ಕೋಣೆಗಳನ್ನು ಇಷ್ಟಪಟ್ಟಿದ್ದೀರಿ.',
    undo: 'ಕೊನೆಯ ಉತ್ತರವನ್ನು ರದ್ದುಮಾಡಿ',
    saving: 'ಉಳಿಸಲಾಗುತ್ತಿದೆ…',
    finishNow: 'ಈಗಲೇ ಮುಗಿಸಿ ನನ್ನ ಸ್ಟೈಲ್ ನೋಡಿ',
    seeStyle: 'ನನ್ನ ಸ್ಟೈಲ್ ನೋಡಿ',
    noFavourite: 'ಇನ್ನೂ ಸ್ಪಷ್ಟ ಇಷ್ಟ ಇಲ್ಲ',
    passedMost:
      'ನೀವು ಹೆಚ್ಚಿನ ಕೋಣೆಗಳನ್ನು ಬಿಟ್ಟಿದ್ದೀರಿ, ಆದ್ದರಿಂದ ಕಲೆಕ್ಷನ್‌ಗಳು ಎಂದಿನ ಕ್ರಮದಲ್ಲೇ ಇರುತ್ತವೆ. <link>ಕ್ವಿಜ್ ಮತ್ತೆ ಮಾಡಿ</link>, ನೀವು ವಾಸಿಸಬಹುದಾದ ಕೆಲವು ಕೋಣೆಗಳನ್ನು ಇಷ್ಟಪಡಿ.',
    yourRooms: 'ನಿಮ್ಮ ಕೋಣೆಗಳು',
    stylesBest: 'ಸ್ಟೈಲ್‌ಗಳು, ಉತ್ತಮವಾದವು ಮೊದಲು',
    roomsLiked: 'ನೀವು ಹೆಚ್ಚು ಇಷ್ಟಪಟ್ಟ ಕೋಣೆಗಳು',
    metaTitle: 'ನಿಮ್ಮ ಸ್ಟೈಲ್ ಕಂಡುಕೊಳ್ಳಿ',
    metaDescription:
      'ಎರಡು ನಿಮಿಷ ಕೋಣೆಗಳ ಫೋಟೋಗಳನ್ನು ಇಷ್ಟಪಡಿ ಅಥವಾ ಬಿಡಿ, ನಿಮಗೆ ಹೊಂದುವ ಕಲೆಕ್ಷನ್‌ಗಳನ್ನು ಮೊದಲು ನೋಡಿ.',
    yourStyle: 'ನಿಮ್ಮ ಸ್ಟೈಲ್',
    eyebrow: 'ಸ್ಟೈಲ್ ಕ್ವಿಜ್ · ಸುಮಾರು ಎರಡು ನಿಮಿಷ',
    lede: 'ನೀವು ವಾಸಿಸಬಹುದಾದ ಕೋಣೆಗಳನ್ನು ಇಷ್ಟಪಡಿ, ಉಳಿದವನ್ನು ಬಿಡಿ. ನಿಮಗೆ ಹೊಂದುವ ಕಲೆಕ್ಷನ್‌ಗಳನ್ನು ನಾವು ಮೊದಲು ಇಡುತ್ತೇವೆ; ಏನನ್ನೂ ಮರೆಮಾಡುವುದಿಲ್ಲ.',
    seeCollections: 'ನಿಮ್ಮ ಕ್ರಮದಲ್ಲಿ ಕಲೆಕ್ಷನ್‌ಗಳನ್ನು ನೋಡಿ',
    takeAgain: 'ಕ್ವಿಜ್ ಮತ್ತೆ ಮಾಡಿ',
    accountLearning:
      'ನಿಮ್ಮ ಬೋರ್ಡ್‌ಗಳು ಮತ್ತು ಡೆಲಿವರಿಯಾದ ಆರ್ಡರ್‌ಗಳೂ ಇದನ್ನು ರೂಪಿಸುತ್ತವೆ. <link>ನಿಮ್ಮ ಸ್ಟೈಲ್ ನಿರ್ವಹಿಸಿ</link>',
    accountAnswers:
      'ನಿಮ್ಮ ಉತ್ತರಗಳು ಮಾತ್ರ ಇದನ್ನು ರೂಪಿಸುತ್ತವೆ. <privacy>ನಿಮ್ಮ ಬೋರ್ಡ್‌ಗಳು ಮತ್ತು ಆರ್ಡರ್‌ಗಳನ್ನೂ ಲೆಕ್ಕಕ್ಕೆ ತೆಗೆದುಕೊಳ್ಳಲಿ</privacy>, ಅಥವಾ <manage>ನಿಮ್ಮ ಸ್ಟೈಲ್ ನಿರ್ವಹಿಸಿ</manage>.',
    device:
      'ಸೈನ್ ಇನ್ ಮಾಡುವ ಮೊದಲು ಈ ಸಾಧನದಲ್ಲಿ ಮಾಡಿದ ಕ್ವಿಜ್‌ನಿಂದ; ಇದು ಇನ್ನೂ ನಿಮ್ಮ ಖಾತೆಯಲ್ಲಿ ಇಲ್ಲ. <link>ಇದನ್ನು ನಿಮ್ಮ ಖಾತೆಯಲ್ಲಿ ಇಡಿ</link>',
    guest:
      'ಈ ಸಾಧನದಲ್ಲಿ ಮಾತ್ರ ಇಡಲಾಗಿದೆ. ಇದನ್ನು ನಿಮ್ಮ ಖಾತೆಯಲ್ಲಿ ಇಡಲು <link>ಸೈನ್ ಇನ್ ಮಾಡಿ</link>; ಇದು ಒಮ್ಮೆ, ತಾನಾಗಿಯೇ ಹೋಗುತ್ತದೆ.',
    noScript: 'ಕ್ವಿಜ್‌ಗೆ ನಿಮ್ಮ ಬ್ರೌಸರ್‌ನಲ್ಲಿ JavaScript ಆನ್ ಆಗಿರಬೇಕು.',
    closed: 'ಸ್ಟೈಲ್ ಕ್ವಿಜ್ ಈಗ ತೆರೆದಿಲ್ಲ. <link>ಸಾಮಗ್ರಿಗಳನ್ನು ನೋಡಿ</link>',
    closedServices: 'ಸ್ಟೈಲ್ ಕ್ವಿಜ್ ಈಗ ತೆರೆದಿಲ್ಲ. <link>ನಮ್ಮ ಸೇವೆಗಳನ್ನು ನೋಡಿ</link>',
    accountIntro:
      'ಇದು ಮುಖಪುಟ ಮತ್ತು ವರ್ಗದ ಪುಟಗಳಲ್ಲಿ ನಿಮಗೆ ಹೊಂದುವ ಕಲೆಕ್ಷನ್‌ಗಳನ್ನು ಮೊದಲು ಇಡುತ್ತದೆ, ಮತ್ತು ಇಂಟೀರಿಯರ್ಸ್ ವಿನಂತಿಯ ಸ್ಟೈಲ್ ಅನ್ನು ನೀವು ಬದಲಾಯಿಸಲು ತುಂಬುತ್ತದೆ. ಏನನ್ನೂ ಮರೆಮಾಡುವುದಿಲ್ಲ.',
    guestTitle: 'ಈ ಸಾಧನದಲ್ಲಿರುವ ಕ್ವಿಜ್ ಉತ್ತರಗಳು',
    guestTaken: 'ನೀವು ಸೈನ್ ಇನ್ ಮಾಡುವ ಮೊದಲು, {date} ರಂದು ಕ್ವಿಜ್ ಮಾಡಿದ್ದೀರಿ.',
    keepAnswers: 'ನಿಮ್ಮ ಕ್ವಿಜ್ ಉತ್ತರಗಳನ್ನು ಇಟ್ಟುಕೊಳ್ಳಿ',
    fromQuiz: '{date} ರ ನಿಮ್ಮ ಕ್ವಿಜ್‌ನಿಂದ',
    noQuiz: 'ಇನ್ನೂ ಯಾವುದೇ ಕ್ವಿಜ್ ಮಾಡಿಲ್ಲ',
    quizPrompt:
      'ಎರಡು ನಿಮಿಷ ಕೋಣೆಗಳ ಫೋಟೋಗಳನ್ನು ಇಷ್ಟಪಡಿ ಅಥವಾ ಬಿಡಿ, ನಿಮಗೆ ಏನು ಹೊಂದುತ್ತದೆ ಎಂದು ನಾವು ತಿಳಿಯುತ್ತೇವೆ.',
    learningYear:
      'ಕಳೆದ ಒಂದು ವರ್ಷದ ನಿಮ್ಮ ಬೋರ್ಡ್‌ಗಳು ಮತ್ತು ಡೆಲಿವರಿಯಾದ ಆರ್ಡರ್‌ಗಳೂ ಇದನ್ನು ರೂಪಿಸುತ್ತವೆ.',
    onlyQuiz:
      'ನಿಮ್ಮ ಕ್ವಿಜ್ ಉತ್ತರಗಳು ಮಾತ್ರ ಇದನ್ನು ರೂಪಿಸುತ್ತವೆ. <link>ನಿಮ್ಮ ಬೋರ್ಡ್‌ಗಳು ಮತ್ತು ಆರ್ಡರ್‌ಗಳನ್ನೂ ಲೆಕ್ಕಕ್ಕೆ ತೆಗೆದುಕೊಳ್ಳಲಿ</link>.',
    retake: 'ಕ್ವಿಜ್ ಮತ್ತೆ ಮಾಡಿ',
    take: 'ಕ್ವಿಜ್ ಮಾಡಿ',
    unavailableTitle: 'ನಿಮ್ಮ ಸ್ಟೈಲ್ ಸ್ವಲ್ಪ ಸಮಯ ಲಭ್ಯವಿಲ್ಲ',
    unavailableText:
      'ಈಗ ಅದನ್ನು ಓದಲು ನಮಗೆ ಆಗಲಿಲ್ಲ; ಸ್ವಲ್ಪ ಹೊತ್ತಿನಲ್ಲಿ ಪುಟವನ್ನು ರಿಫ್ರೆಶ್ ಮಾಡಿ. ನೀವು ಅದನ್ನು ಈಗಲೂ ಅಳಿಸಬಹುದು.',
    deleteTitle: 'ನಿಮ್ಮ ಸ್ಟೈಲ್ ಪ್ರೊಫೈಲ್ ಅಳಿಸಿ',
    deleteText:
      'ನಾವು ನಿಮ್ಮ ಕ್ವಿಜ್ ಉತ್ತರಗಳನ್ನು ಅಳಿಸುತ್ತೇವೆ ಮತ್ತು ನಿಮಗಾಗಿ ಕಲೆಕ್ಷನ್‌ಗಳನ್ನು ಕ್ರಮಗೊಳಿಸುವುದನ್ನು ನಿಲ್ಲಿಸುತ್ತೇವೆ. ನಿಮ್ಮ ಬೋರ್ಡ್‌ಗಳು ಮತ್ತು ಆರ್ಡರ್‌ಗಳು ಹಾಗೆಯೇ ಇರುತ್ತವೆ.',
    deleteButton: 'ನನ್ನ ಸ್ಟೈಲ್ ಪ್ರೊಫೈಲ್ ಅಳಿಸಿ',
  },
});
