// The market band beside each quoted line (lib/account/price-bands.ts; fair-price-band.md §6):
// the band, where a quote's rate sits, and how the band is worked out.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountPriceBands = defineCatalogue('libAccountPriceBands', {
  en: {
    band: 'Typical in {city}: {range} per {unit}',
    'position.below': 'Below the typical range',
    'position.within': 'Within the typical range',
    'position.above': 'Above the typical range',
    explainTitle: 'How the typical range is worked out',
    explainSource:
      'It is the middle half of the rates customers agreed to pay in contracts signed on {brand} for the same work in {city} in the last {months} months: a quarter of them paid less than the range, a quarter more.',
    explainSample:
      'Each range shown here comes from at least {contracts} signed contracts with at least {businesses} different businesses.',
    explainUpdated: 'Last worked out on {date}.',
    explainPrivacy:
      'A range is shown only where enough contracts back it, so no business’s own price can be read from it. Where there are too few, no range is shown.',
    explainGuide:
      'It is a guide, not a promise of a fair price: materials, finish, quantities and site conditions all change what a fair price is. If a line is outside the range, ask the contractor about it on that line.',
  },
  hi: {
    band: '{city} में आम दर: {range} प्रति {unit}',
    'position.below': 'आम दायरे से कम',
    'position.within': 'आम दायरे के भीतर',
    'position.above': 'आम दायरे से ऊपर',
    explainTitle: 'आम दायरा कैसे निकाला जाता है',
    explainSource:
      'यह पिछले {months} महीनों में {city} में इसी काम के लिए {brand} पर साइन हुए अनुबंधों में ग्राहकों द्वारा तय दरों का बीच का आधा हिस्सा है: एक चौथाई ने इस दायरे से कम दिया, एक चौथाई ने ज़्यादा।',
    explainSample:
      'यहाँ दिखाया गया हर दायरा कम से कम {businesses} अलग-अलग कारोबारों के कम से कम {contracts} साइन किए गए अनुबंधों से बना है।',
    explainUpdated: 'आख़िरी बार {date} को निकाला गया।',
    explainPrivacy:
      'दायरा तभी दिखाया जाता है जब पर्याप्त अनुबंध हों, ताकि किसी कारोबार की अपनी कीमत उससे न पढ़ी जा सके। जहाँ बहुत कम हों, वहाँ कोई दायरा नहीं दिखता।',
    explainGuide:
      'यह एक मार्गदर्शन है, उचित कीमत का वादा नहीं: सामग्री, फ़िनिश, मात्रा और साइट की स्थिति, सब उचित कीमत बदलते हैं। अगर कोई लाइन दायरे से बाहर है, तो उसी लाइन पर ठेकेदार से पूछें।',
  },
  kn: {
    band: '{city} ನಲ್ಲಿ ಸಾಮಾನ್ಯ ದರ: ಪ್ರತಿ {unit} {range}',
    'position.below': 'ಸಾಮಾನ್ಯ ಶ್ರೇಣಿಗಿಂತ ಕಡಿಮೆ',
    'position.within': 'ಸಾಮಾನ್ಯ ಶ್ರೇಣಿಯ ಒಳಗೆ',
    'position.above': 'ಸಾಮಾನ್ಯ ಶ್ರೇಣಿಗಿಂತ ಹೆಚ್ಚು',
    explainTitle: 'ಸಾಮಾನ್ಯ ಶ್ರೇಣಿಯನ್ನು ಹೇಗೆ ಲೆಕ್ಕ ಹಾಕಲಾಗುತ್ತದೆ',
    explainSource:
      'ಕಳೆದ {months} ತಿಂಗಳುಗಳಲ್ಲಿ {city} ನಲ್ಲಿ ಇದೇ ಕೆಲಸಕ್ಕೆ {brand} ನಲ್ಲಿ ಸಹಿ ಮಾಡಿದ ಒಪ್ಪಂದಗಳಲ್ಲಿ ಗ್ರಾಹಕರು ಒಪ್ಪಿದ ದರಗಳ ನಡುವಿನ ಅರ್ಧ ಭಾಗ ಇದು: ಕಾಲು ಭಾಗದಷ್ಟು ಜನ ಈ ಶ್ರೇಣಿಗಿಂತ ಕಡಿಮೆ, ಕಾಲು ಭಾಗದಷ್ಟು ಜನ ಹೆಚ್ಚು ಪಾವತಿಸಿದ್ದಾರೆ.',
    explainSample:
      'ಇಲ್ಲಿ ತೋರಿಸಿದ ಪ್ರತಿ ಶ್ರೇಣಿಯು ಕನಿಷ್ಠ {businesses} ಬೇರೆ ಬೇರೆ ವ್ಯವಹಾರಗಳ ಕನಿಷ್ಠ {contracts} ಸಹಿ ಮಾಡಿದ ಒಪ್ಪಂದಗಳಿಂದ ಬಂದಿದೆ.',
    explainUpdated: 'ಕೊನೆಯದಾಗಿ {date} ರಂದು ಲೆಕ್ಕ ಹಾಕಲಾಗಿದೆ.',
    explainPrivacy:
      'ಸಾಕಷ್ಟು ಒಪ್ಪಂದಗಳಿದ್ದಾಗ ಮಾತ್ರ ಶ್ರೇಣಿಯನ್ನು ತೋರಿಸಲಾಗುತ್ತದೆ, ಹೀಗಾಗಿ ಯಾವುದೇ ವ್ಯವಹಾರದ ಸ್ವಂತ ಬೆಲೆಯನ್ನು ಅದರಿಂದ ಓದಲಾಗದು. ತುಂಬಾ ಕಡಿಮೆ ಇದ್ದಲ್ಲಿ ಯಾವುದೇ ಶ್ರೇಣಿ ತೋರಿಸುವುದಿಲ್ಲ.',
    explainGuide:
      'ಇದು ಮಾರ್ಗದರ್ಶನ, ನ್ಯಾಯಯುತ ಬೆಲೆಯ ಭರವಸೆಯಲ್ಲ: ಸಾಮಗ್ರಿ, ಫಿನಿಶ್, ಪ್ರಮಾಣ ಮತ್ತು ಸೈಟ್‌ನ ಸ್ಥಿತಿ ಎಲ್ಲವೂ ನ್ಯಾಯಯುತ ಬೆಲೆಯನ್ನು ಬದಲಾಯಿಸುತ್ತವೆ. ಒಂದು ಸಾಲು ಶ್ರೇಣಿಯ ಹೊರಗಿದ್ದರೆ, ಆ ಸಾಲಿನಲ್ಲೇ ಗುತ್ತಿಗೆದಾರರನ್ನು ಕೇಳಿ.',
  },
});
