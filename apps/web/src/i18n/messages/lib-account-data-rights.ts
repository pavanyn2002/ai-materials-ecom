// The customer's data rights in words (lib/account/data-rights.ts): download, erasure, consents.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountDataRights = defineCatalogue('libAccountDataRights', {
  en: {
    downloadAsk: 'Get a copy of everything we hold about you, as a zip file.',
    downloadGathering: 'We are gathering your data. This page shows the download when it is ready.',
    downloadReady: 'Your download is ready until {date}.',
    downloadReadySoon: 'Your download is ready until soon.',
    downloadByHand:
      'Our team is finishing your download by hand; we will be in touch if we need anything.',
    closed: 'Our team closed your last request: {reason}',
    downloadExpired: 'Your last download has expired; ask for a new one any time.',
    erasureAsk:
      'Erase your account and the personal data we hold, except what the law makes us keep.',
    erasureScheduled: 'Your account will be erased on {date}. Until then you can change your mind.',
    erasureScheduledShown:
      'Your account will be erased on the date shown. Until then you can change your mind.',
    erasureWaiting: 'Your account will be erased once these are finished. We check every day.',
    erasureByHand: 'Our team is finishing your erasure by hand.',
    erasureInProgress: 'Your account is being erased.',
    erasureDone: 'Your account was erased.',
    'purpose.account': 'Your account and its sign-in',
    'purpose.transactional': 'Messages about your projects, jobs and orders',
    'purpose.marketing': 'Offers and news',
    'purpose.analytics': 'Counting what you do in the shop',
    'purpose.personalisation': 'Boards and orders shaping your style',
    given: 'Given',
    givenOn: 'Given on {date}',
    givenNotice: 'Given (notice {version})',
    givenOnNotice: 'Given on {date} (notice {version})',
    withdrawnOn: 'Withdrawn on {date}',
    notGiven: 'Not given',
  },
  hi: {
    downloadAsk: 'हमारे पास आपके बारे में जो कुछ भी है, उसकी एक कॉपी zip फ़ाइल के रूप में पाएँ।',
    downloadGathering: 'हम आपका डेटा इकट्ठा कर रहे हैं। तैयार होने पर डाउनलोड इसी पेज पर दिखेगा।',
    downloadReady: 'आपका डाउनलोड {date} तक तैयार है।',
    downloadReadySoon: 'आपका डाउनलोड कुछ ही समय तक तैयार है।',
    downloadByHand:
      'हमारी टीम आपका डाउनलोड खुद तैयार कर रही है; कुछ चाहिए होगा तो हम आपसे संपर्क करेंगे।',
    closed: 'हमारी टीम ने आपका पिछला अनुरोध बंद कर दिया: {reason}',
    downloadExpired: 'आपका पिछला डाउनलोड खत्म हो गया है; कभी भी नया माँगें।',
    erasureAsk:
      'अपना खाता और हमारे पास मौजूद आपका निजी डेटा मिटाएँ, सिवाय उसके जिसे कानून के तहत हमें रखना ज़रूरी है।',
    erasureScheduled: 'आपका खाता {date} को मिटा दिया जाएगा। तब तक आप अपना फ़ैसला बदल सकते हैं।',
    erasureScheduledShown:
      'आपका खाता दिखाई गई तारीख को मिटा दिया जाएगा। तब तक आप अपना फ़ैसला बदल सकते हैं।',
    erasureWaiting: 'ये पूरे होते ही आपका खाता मिटा दिया जाएगा। हम हर दिन जाँचते हैं।',
    erasureByHand: 'हमारी टीम आपका डेटा मिटाने का काम खुद पूरा कर रही है।',
    erasureInProgress: 'आपका खाता मिटाया जा रहा है।',
    erasureDone: 'आपका खाता मिटा दिया गया।',
    'purpose.account': 'आपका खाता और उसका साइन-इन',
    'purpose.transactional': 'आपके प्रोजेक्ट, काम और ऑर्डर के बारे में संदेश',
    'purpose.marketing': 'ऑफ़र और खबरें',
    'purpose.analytics': 'दुकान में आप क्या करते हैं, उसकी गिनती',
    'purpose.personalisation': 'बोर्ड और ऑर्डर से आपकी स्टाइल तय करना',
    given: 'दी गई',
    givenOn: '{date} को दी गई',
    givenNotice: 'दी गई (सूचना {version})',
    givenOnNotice: '{date} को दी गई (सूचना {version})',
    withdrawnOn: '{date} को वापस ली गई',
    notGiven: 'नहीं दी गई',
  },
  kn: {
    downloadAsk: 'ನಿಮ್ಮ ಬಗ್ಗೆ ನಮ್ಮ ಬಳಿ ಇರುವ ಎಲ್ಲದರ ಪ್ರತಿಯನ್ನು zip ಫೈಲ್ ಆಗಿ ಪಡೆಯಿರಿ.',
    downloadGathering:
      'ನಾವು ನಿಮ್ಮ ಡೇಟಾವನ್ನು ಸಂಗ್ರಹಿಸುತ್ತಿದ್ದೇವೆ. ಸಿದ್ಧವಾದಾಗ ಡೌನ್‌ಲೋಡ್ ಈ ಪುಟದಲ್ಲಿ ಕಾಣುತ್ತದೆ.',
    downloadReady: 'ನಿಮ್ಮ ಡೌನ್‌ಲೋಡ್ {date} ರವರೆಗೆ ಸಿದ್ಧವಿದೆ.',
    downloadReadySoon: 'ನಿಮ್ಮ ಡೌನ್‌ಲೋಡ್ ಸ್ವಲ್ಪ ಸಮಯದವರೆಗೆ ಮಾತ್ರ ಸಿದ್ಧವಿದೆ.',
    downloadByHand:
      'ನಮ್ಮ ತಂಡ ನಿಮ್ಮ ಡೌನ್‌ಲೋಡ್ ಅನ್ನು ಕೈಯಾರೆ ಪೂರ್ಣಗೊಳಿಸುತ್ತಿದೆ; ಏನಾದರೂ ಬೇಕಿದ್ದರೆ ನಾವು ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸುತ್ತೇವೆ.',
    closed: 'ನಮ್ಮ ತಂಡ ನಿಮ್ಮ ಹಿಂದಿನ ವಿನಂತಿಯನ್ನು ಮುಚ್ಚಿದೆ: {reason}',
    downloadExpired: 'ನಿಮ್ಮ ಹಿಂದಿನ ಡೌನ್‌ಲೋಡ್‌ನ ಅವಧಿ ಮುಗಿದಿದೆ; ಯಾವಾಗ ಬೇಕಾದರೂ ಹೊಸದನ್ನು ಕೇಳಿ.',
    erasureAsk:
      'ನಿಮ್ಮ ಖಾತೆ ಮತ್ತು ನಮ್ಮ ಬಳಿ ಇರುವ ವೈಯಕ್ತಿಕ ಡೇಟಾವನ್ನು ಅಳಿಸಿ, ಕಾನೂನು ನಮಗೆ ಇಟ್ಟುಕೊಳ್ಳಲು ಹೇಳುವುದನ್ನು ಹೊರತುಪಡಿಸಿ.',
    erasureScheduled:
      'ನಿಮ್ಮ ಖಾತೆಯನ್ನು {date} ರಂದು ಅಳಿಸಲಾಗುತ್ತದೆ. ಅಲ್ಲಿಯವರೆಗೆ ನೀವು ನಿಮ್ಮ ನಿರ್ಧಾರ ಬದಲಾಯಿಸಬಹುದು.',
    erasureScheduledShown:
      'ನಿಮ್ಮ ಖಾತೆಯನ್ನು ತೋರಿಸಿದ ದಿನಾಂಕದಂದು ಅಳಿಸಲಾಗುತ್ತದೆ. ಅಲ್ಲಿಯವರೆಗೆ ನೀವು ನಿಮ್ಮ ನಿರ್ಧಾರ ಬದಲಾಯಿಸಬಹುದು.',
    erasureWaiting: 'ಇವು ಮುಗಿದ ತಕ್ಷಣ ನಿಮ್ಮ ಖಾತೆಯನ್ನು ಅಳಿಸಲಾಗುತ್ತದೆ. ನಾವು ಪ್ರತಿದಿನ ಪರಿಶೀಲಿಸುತ್ತೇವೆ.',
    erasureByHand: 'ನಮ್ಮ ತಂಡ ನಿಮ್ಮ ಅಳಿಸುವಿಕೆಯನ್ನು ಕೈಯಾರೆ ಪೂರ್ಣಗೊಳಿಸುತ್ತಿದೆ.',
    erasureInProgress: 'ನಿಮ್ಮ ಖಾತೆಯನ್ನು ಅಳಿಸಲಾಗುತ್ತಿದೆ.',
    erasureDone: 'ನಿಮ್ಮ ಖಾತೆಯನ್ನು ಅಳಿಸಲಾಗಿದೆ.',
    'purpose.account': 'ನಿಮ್ಮ ಖಾತೆ ಮತ್ತು ಅದರ ಸೈನ್-ಇನ್',
    'purpose.transactional': 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗಳು, ಕೆಲಸಗಳು ಮತ್ತು ಆರ್ಡರ್‌ಗಳ ಬಗ್ಗೆ ಸಂದೇಶಗಳು',
    'purpose.marketing': 'ಆಫರ್‌ಗಳು ಮತ್ತು ಸುದ್ದಿಗಳು',
    'purpose.analytics': 'ಅಂಗಡಿಯಲ್ಲಿ ನೀವು ಏನು ಮಾಡುತ್ತೀರಿ ಎಂಬುದರ ಎಣಿಕೆ',
    'purpose.personalisation': 'ಬೋರ್ಡ್‌ಗಳು ಮತ್ತು ಆರ್ಡರ್‌ಗಳಿಂದ ನಿಮ್ಮ ಶೈಲಿ ರೂಪಿಸುವುದು',
    given: 'ನೀಡಲಾಗಿದೆ',
    givenOn: '{date} ರಂದು ನೀಡಲಾಗಿದೆ',
    givenNotice: 'ನೀಡಲಾಗಿದೆ (ಸೂಚನೆ {version})',
    givenOnNotice: '{date} ರಂದು ನೀಡಲಾಗಿದೆ (ಸೂಚನೆ {version})',
    withdrawnOn: '{date} ರಂದು ಹಿಂಪಡೆಯಲಾಗಿದೆ',
    notGiven: 'ನೀಡಿಲ್ಲ',
  },
});
