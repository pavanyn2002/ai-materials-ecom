// The project's materials pages (account/projects/[id]/materials and its order review).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsMaterials = defineCatalogue('projectsMaterials', {
  en: {
    title: 'Materials',
    yourProject: 'Your project',
    deliveredTo: 'Delivered to your site in {city}',
    deliveredToClosed:
      'Delivered to your site in {city} · the list is closed now the project is not under way',
    ordersLabel: 'Orders',
    reviewTitle: 'Review your order',
    nothingTitle: 'Nothing to order from this seller',
    nothingBody:
      'Everything they offer on your list is already ordered, or the list is closed. <link>Back to your materials</link>',
  },
  hi: {
    title: 'सामग्री',
    yourProject: 'आपका प्रोजेक्ट',
    deliveredTo: '{city} में आपकी साइट पर पहुँचाई जाएगी',
    deliveredToClosed:
      '{city} में आपकी साइट पर पहुँचाई जाएगी · प्रोजेक्ट अब चालू नहीं है, इसलिए सूची बंद है',
    ordersLabel: 'ऑर्डर',
    reviewTitle: 'अपना ऑर्डर जाँचें',
    nothingTitle: 'इस विक्रेता से ऑर्डर करने को कुछ नहीं',
    nothingBody:
      'आपकी सूची में से जो कुछ वे देते हैं, वह सब पहले ही ऑर्डर हो चुका है, या सूची बंद है। <link>अपनी सामग्री पर वापस जाएँ</link>',
  },
  kn: {
    title: 'ಸಾಮಗ್ರಿಗಳು',
    yourProject: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್',
    deliveredTo: '{city} ನಲ್ಲಿರುವ ನಿಮ್ಮ ಸೈಟ್‌ಗೆ ತಲುಪಿಸಲಾಗುತ್ತದೆ',
    deliveredToClosed:
      '{city} ನಲ್ಲಿರುವ ನಿಮ್ಮ ಸೈಟ್‌ಗೆ ತಲುಪಿಸಲಾಗುತ್ತದೆ · ಪ್ರಾಜೆಕ್ಟ್ ಈಗ ನಡೆಯುತ್ತಿಲ್ಲದ ಕಾರಣ ಪಟ್ಟಿಯನ್ನು ಮುಚ್ಚಲಾಗಿದೆ',
    ordersLabel: 'ಆರ್ಡರ್‌ಗಳು',
    reviewTitle: 'ನಿಮ್ಮ ಆರ್ಡರ್ ಪರಿಶೀಲಿಸಿ',
    nothingTitle: 'ಈ ಮಾರಾಟಗಾರರಿಂದ ಆರ್ಡರ್ ಮಾಡಲು ಏನೂ ಇಲ್ಲ',
    nothingBody:
      'ನಿಮ್ಮ ಪಟ್ಟಿಯಲ್ಲಿ ಅವರು ನೀಡುವ ಎಲ್ಲವನ್ನೂ ಈಗಾಗಲೇ ಆರ್ಡರ್ ಮಾಡಲಾಗಿದೆ, ಅಥವಾ ಪಟ್ಟಿಯನ್ನು ಮುಚ್ಚಲಾಗಿದೆ. <link>ನಿಮ್ಮ ಸಾಮಗ್ರಿಗಳಿಗೆ ಹಿಂತಿರುಗಿ</link>',
  },
});
