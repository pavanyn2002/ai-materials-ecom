// The shop's front and its category pages.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const shopCategories = defineCatalogue('shopCategories', {
  en: {
    categoryDescription:
      '{name}: compare by size, finish and brand, priced with GST from checked sellers.',
    materials: 'Materials',
    kindsOf: 'Kinds of {name}',
    searchIn: 'Search {name}',
    nothingMatches:
      'Nothing in {name} matches that. Take a filter off, or <link>see them all</link>.',
    searchDown: 'Filters and search are back in a moment; here is everything in {name}.',
    pages: 'Pages',
    more: 'More →',
    nothingOnSale: 'Nothing is on sale in {name} yet.',
    listUnavailable: 'This list is unavailable for a moment; refresh to try again.',
    frontTitle: 'Materials',
    frontDescription:
      'Tiles, boards, paint and fittings from checked sellers, priced with GST, delivered to your site. {brand}.',
    frontEyebrow: 'Materials · from checked sellers',
    frontHeading: 'Tile, board, paint and fittings, priced with GST.',
    frontLede:
      'Every product says who sells it, the price with GST against its MRP, and when it reaches your PIN code.',
    categories: 'Categories',
    inCategory: 'In {name}',
    categoriesUnavailable:
      'The categories are unavailable for a moment. Search still works, or call us on <call>{phone}</call>.',
  },
  hi: {
    categoryDescription:
      '{name}: साइज़, फ़िनिश और ब्रांड से तुलना करें, जाँचे गए विक्रेताओं से GST सहित कीमत पर।',
    materials: 'सामग्री',
    kindsOf: '{name} के प्रकार',
    searchIn: '{name} में खोजें',
    nothingMatches:
      '{name} में इससे कुछ मेल नहीं खाता। कोई फ़िल्टर हटाएँ, या <link>सब देखें</link>।',
    searchDown: 'फ़िल्टर और खोज थोड़ी देर में लौट आएँगे; यहाँ {name} की सारी चीज़ें हैं।',
    pages: 'पेज',
    more: 'और →',
    nothingOnSale: '{name} में अभी कुछ भी बिक्री पर नहीं है।',
    listUnavailable:
      'यह सूची अभी कुछ देर के लिए उपलब्ध नहीं है; फिर से कोशिश करने के लिए पेज रीफ़्रेश करें।',
    frontTitle: 'सामग्री',
    frontDescription:
      'जाँचे गए विक्रेताओं से टाइलें, बोर्ड, पेंट और फ़िटिंग, GST सहित कीमत पर, आपकी साइट तक पहुँचाई गई। {brand}।',
    frontEyebrow: 'सामग्री · जाँचे गए विक्रेताओं से',
    frontHeading: 'टाइल, बोर्ड, पेंट और फ़िटिंग, GST सहित कीमत पर।',
    frontLede:
      'हर उत्पाद बताता है कि उसे कौन बेचता है, MRP के मुकाबले GST सहित कीमत, और वह आपके PIN कोड तक कब पहुँचता है।',
    categories: 'श्रेणियाँ',
    inCategory: '{name} में',
    categoriesUnavailable:
      'श्रेणियाँ अभी कुछ देर के लिए उपलब्ध नहीं हैं। खोज फिर भी काम करती है, या हमें <call>{phone}</call> पर कॉल करें।',
  },
  kn: {
    categoryDescription:
      '{name}: ಗಾತ್ರ, ಫಿನಿಶ್ ಮತ್ತು ಬ್ರ್ಯಾಂಡ್ ಪ್ರಕಾರ ಹೋಲಿಸಿ, ಪರಿಶೀಲಿಸಿದ ಮಾರಾಟಗಾರರಿಂದ GST ಸೇರಿ ಬೆಲೆಯಲ್ಲಿ.',
    materials: 'ಸಾಮಗ್ರಿಗಳು',
    kindsOf: '{name} ನ ಬಗೆಗಳು',
    searchIn: '{name} ನಲ್ಲಿ ಹುಡುಕಿ',
    nothingMatches:
      '{name} ನಲ್ಲಿ ಇದಕ್ಕೆ ಯಾವುದೂ ಹೊಂದುತ್ತಿಲ್ಲ. ಒಂದು ಫಿಲ್ಟರ್ ತೆಗೆಯಿರಿ, ಅಥವಾ <link>ಎಲ್ಲವನ್ನೂ ನೋಡಿ</link>.',
    searchDown:
      'ಫಿಲ್ಟರ್‌ಗಳು ಮತ್ತು ಹುಡುಕಾಟ ಸ್ವಲ್ಪ ಹೊತ್ತಿನಲ್ಲಿ ಮರಳುತ್ತವೆ; {name} ನಲ್ಲಿರುವ ಎಲ್ಲವೂ ಇಲ್ಲಿದೆ.',
    pages: 'ಪುಟಗಳು',
    more: 'ಇನ್ನಷ್ಟು →',
    nothingOnSale: '{name} ನಲ್ಲಿ ಇನ್ನೂ ಯಾವುದೂ ಮಾರಾಟದಲ್ಲಿಲ್ಲ.',
    listUnavailable: 'ಈ ಪಟ್ಟಿ ಸ್ವಲ್ಪ ಹೊತ್ತು ಲಭ್ಯವಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಲು ಪುಟವನ್ನು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    frontTitle: 'ಸಾಮಗ್ರಿಗಳು',
    frontDescription:
      'ಪರಿಶೀಲಿಸಿದ ಮಾರಾಟಗಾರರಿಂದ ಟೈಲ್‌ಗಳು, ಬೋರ್ಡ್‌ಗಳು, ಪೇಂಟ್ ಮತ್ತು ಫಿಟ್ಟಿಂಗ್‌ಗಳು, GST ಸೇರಿ ಬೆಲೆಯಲ್ಲಿ, ನಿಮ್ಮ ಸೈಟ್‌ಗೆ ತಲುಪಿಸಲಾಗುತ್ತದೆ. {brand}.',
    frontEyebrow: 'ಸಾಮಗ್ರಿಗಳು · ಪರಿಶೀಲಿಸಿದ ಮಾರಾಟಗಾರರಿಂದ',
    frontHeading: 'ಟೈಲ್, ಬೋರ್ಡ್, ಪೇಂಟ್ ಮತ್ತು ಫಿಟ್ಟಿಂಗ್‌ಗಳು, GST ಸೇರಿ ಬೆಲೆಯಲ್ಲಿ.',
    frontLede:
      'ಪ್ರತಿ ಉತ್ಪನ್ನವೂ ಅದನ್ನು ಯಾರು ಮಾರುತ್ತಾರೆ, MRP ಗೆ ಹೋಲಿಸಿ GST ಸೇರಿ ಬೆಲೆ, ಮತ್ತು ಅದು ನಿಮ್ಮ PIN ಕೋಡ್ ತಲುಪುವುದು ಯಾವಾಗ ಎಂದು ಹೇಳುತ್ತದೆ.',
    categories: 'ವರ್ಗಗಳು',
    inCategory: '{name} ನಲ್ಲಿ',
    categoriesUnavailable:
      'ವರ್ಗಗಳು ಸ್ವಲ್ಪ ಹೊತ್ತು ಲಭ್ಯವಿಲ್ಲ. ಹುಡುಕಾಟ ಈಗಲೂ ಕೆಲಸ ಮಾಡುತ್ತದೆ, ಅಥವಾ ನಮಗೆ <call>{phone}</call> ಗೆ ಕರೆ ಮಾಡಿ.',
  },
});
