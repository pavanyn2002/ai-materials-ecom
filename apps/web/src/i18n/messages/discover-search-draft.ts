// Search filters drafted from a sentence (docs/design/grounded-assistance.md §3.4; plan
// TD-20): the form that asks, the drafted filters in words for the shopper to check, and the
// reasons there is no draft. Hindi and Kannada: machine drafts for the owner's translator to
// review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const discoverSearchDraft = defineCatalogue('discoverSearchDraft', {
  en: {
    title: 'Describe what you need',
    label: 'In a sentence, in English',
    placeholder: 'matt grey floor tiles under 80 a box, in stock',
    ask: 'Draft filters',
    asking: 'Drafting filters',
    draftTitle: 'Filters drafted from your words',
    check:
      'Only filters this catalogue has, and only figures you wrote. Check them, then apply: the results and what is in stock come from the search itself.',
    apply: 'Search with these filters',
    dropped: 'Left out, because the catalogue has no such filter: {n}.',
    chipCategory: 'In {name}',
    chipFacet: '{label}: {value}',
    chipBrand: 'Brand: {brand}',
    chipPriceMax: 'Up to {max}',
    chipPriceMin: 'From {min}',
    chipPriceBetween: '{min} to {max}',
    chipInStock: 'In stock',
    chipDispatch: 'Ships within {days} days',
    chipWords: 'Words searched: {words}',
    reasonSignIn: 'Sign in to have filters drafted from a sentence. The search box works without.',
    reasonSentence: 'Write a few words about what you need.',
    reasonDisabled: 'Drafting filters is switched off. The search box and filters work as always.',
    reasonQuota: 'Today’s drafts are used up. The search box and filters work as always.',
    reasonNothing:
      'Nothing in your sentence matched a filter this catalogue has. Try the search box with your own words.',
    reasonFailed:
      'No filters could be drafted just now. The search box and filters work as always.',
  },
  hi: {
    title: 'बताइए आपको क्या चाहिए',
    label: 'एक वाक्य में, अंग्रेज़ी में',
    placeholder: 'जैसे: matt grey floor tiles under 80 a box, in stock',
    ask: 'फ़िल्टर तैयार करें',
    asking: 'फ़िल्टर तैयार हो रहे हैं',
    draftTitle: 'आपके शब्दों से तैयार फ़िल्टर',
    check:
      'केवल वही फ़िल्टर जो इस कैटलॉग में हैं, और केवल वही आँकड़े जो आपने लिखे। इन्हें जाँचें, फिर लागू करें: नतीजे और स्टॉक की जानकारी खोज से ही आती है।',
    apply: 'इन फ़िल्टरों से खोजें',
    dropped: 'छोड़ दिए गए, क्योंकि कैटलॉग में ऐसा फ़िल्टर नहीं है: {n}।',
    chipCategory: '{name} में',
    chipFacet: '{label}: {value}',
    chipBrand: 'ब्रांड: {brand}',
    chipPriceMax: '{max} तक',
    chipPriceMin: '{min} से',
    chipPriceBetween: '{min} से {max}',
    chipInStock: 'स्टॉक में',
    chipDispatch: '{days} दिन में भेजा जाएगा',
    chipWords: 'खोजे गए शब्द: {words}',
    reasonSignIn:
      'वाक्य से फ़िल्टर तैयार करवाने के लिए साइन इन करें। खोज बॉक्स बिना साइन इन के चलता है।',
    reasonSentence: 'आपको क्या चाहिए, इसके बारे में कुछ शब्द लिखें।',
    reasonDisabled: 'फ़िल्टर तैयार करना बंद है। खोज बॉक्स और फ़िल्टर हमेशा की तरह चलते हैं।',
    reasonQuota: 'आज के मसौदे पूरे हो गए। खोज बॉक्स और फ़िल्टर हमेशा की तरह चलते हैं।',
    reasonNothing:
      'आपके वाक्य में ऐसा कुछ नहीं मिला जो इस कैटलॉग के किसी फ़िल्टर से मेल खाए। खोज बॉक्स में अपने शब्द आज़माएँ।',
    reasonFailed: 'अभी फ़िल्टर तैयार नहीं हो सके। खोज बॉक्स और फ़िल्टर हमेशा की तरह चलते हैं।',
  },
  kn: {
    title: 'ನಿಮಗೆ ಏನು ಬೇಕು ಎಂದು ವಿವರಿಸಿ',
    label: 'ಒಂದು ವಾಕ್ಯದಲ್ಲಿ, ಇಂಗ್ಲಿಷ್‌ನಲ್ಲಿ',
    placeholder: 'ಉದಾ: matt grey floor tiles under 80 a box, in stock',
    ask: 'ಫಿಲ್ಟರ್‌ಗಳನ್ನು ಸಿದ್ಧಪಡಿಸಿ',
    asking: 'ಫಿಲ್ಟರ್‌ಗಳು ಸಿದ್ಧವಾಗುತ್ತಿವೆ',
    draftTitle: 'ನಿಮ್ಮ ಪದಗಳಿಂದ ಸಿದ್ಧಪಡಿಸಿದ ಫಿಲ್ಟರ್‌ಗಳು',
    check:
      'ಈ ಕ್ಯಾಟಲಾಗ್‌ನಲ್ಲಿರುವ ಫಿಲ್ಟರ್‌ಗಳು ಮಾತ್ರ, ಮತ್ತು ನೀವು ಬರೆದ ಅಂಕಿಗಳು ಮಾತ್ರ. ಅವುಗಳನ್ನು ಪರಿಶೀಲಿಸಿ, ನಂತರ ಅನ್ವಯಿಸಿ: ಫಲಿತಾಂಶಗಳು ಮತ್ತು ಸ್ಟಾಕ್ ಮಾಹಿತಿ ಹುಡುಕಾಟದಿಂದಲೇ ಬರುತ್ತವೆ.',
    apply: 'ಈ ಫಿಲ್ಟರ್‌ಗಳೊಂದಿಗೆ ಹುಡುಕಿ',
    dropped: 'ಕ್ಯಾಟಲಾಗ್‌ನಲ್ಲಿ ಅಂತಹ ಫಿಲ್ಟರ್ ಇಲ್ಲದ ಕಾರಣ ಬಿಡಲಾಗಿದೆ: {n}.',
    chipCategory: '{name} ನಲ್ಲಿ',
    chipFacet: '{label}: {value}',
    chipBrand: 'ಬ್ರ್ಯಾಂಡ್: {brand}',
    chipPriceMax: '{max} ವರೆಗೆ',
    chipPriceMin: '{min} ರಿಂದ',
    chipPriceBetween: '{min} ರಿಂದ {max}',
    chipInStock: 'ಸ್ಟಾಕ್‌ನಲ್ಲಿದೆ',
    chipDispatch: '{days} ದಿನಗಳಲ್ಲಿ ರವಾನೆ',
    chipWords: 'ಹುಡುಕಿದ ಪದಗಳು: {words}',
    reasonSignIn:
      'ವಾಕ್ಯದಿಂದ ಫಿಲ್ಟರ್‌ಗಳನ್ನು ಸಿದ್ಧಪಡಿಸಲು ಸೈನ್ ಇನ್ ಮಾಡಿ. ಹುಡುಕಾಟ ಪೆಟ್ಟಿಗೆ ಸೈನ್ ಇನ್ ಇಲ್ಲದೆಯೂ ಕೆಲಸ ಮಾಡುತ್ತದೆ.',
    reasonSentence: 'ನಿಮಗೆ ಏನು ಬೇಕು ಎಂಬುದರ ಬಗ್ಗೆ ಕೆಲವು ಪದಗಳನ್ನು ಬರೆಯಿರಿ.',
    reasonDisabled:
      'ಫಿಲ್ಟರ್ ಸಿದ್ಧಪಡಿಸುವುದನ್ನು ಆಫ್ ಮಾಡಲಾಗಿದೆ. ಹುಡುಕಾಟ ಪೆಟ್ಟಿಗೆ ಮತ್ತು ಫಿಲ್ಟರ್‌ಗಳು ಎಂದಿನಂತೆ ಕೆಲಸ ಮಾಡುತ್ತವೆ.',
    reasonQuota:
      'ಇಂದಿನ ಕರಡುಗಳು ಮುಗಿದಿವೆ. ಹುಡುಕಾಟ ಪೆಟ್ಟಿಗೆ ಮತ್ತು ಫಿಲ್ಟರ್‌ಗಳು ಎಂದಿನಂತೆ ಕೆಲಸ ಮಾಡುತ್ತವೆ.',
    reasonNothing:
      'ನಿಮ್ಮ ವಾಕ್ಯದಲ್ಲಿ ಈ ಕ್ಯಾಟಲಾಗ್‌ನ ಯಾವುದೇ ಫಿಲ್ಟರ್‌ಗೆ ಹೊಂದುವಂಥದ್ದು ಸಿಗಲಿಲ್ಲ. ಹುಡುಕಾಟ ಪೆಟ್ಟಿಗೆಯಲ್ಲಿ ನಿಮ್ಮ ಪದಗಳನ್ನು ಪ್ರಯತ್ನಿಸಿ.',
    reasonFailed:
      'ಈಗ ಫಿಲ್ಟರ್‌ಗಳನ್ನು ಸಿದ್ಧಪಡಿಸಲು ಆಗಲಿಲ್ಲ. ಹುಡುಕಾಟ ಪೆಟ್ಟಿಗೆ ಮತ್ತು ಫಿಲ್ಟರ್‌ಗಳು ಎಂದಿನಂತೆ ಕೆಲಸ ಮಾಡುತ್ತವೆ.',
  },
});
