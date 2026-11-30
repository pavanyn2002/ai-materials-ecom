// Collections: a shelf, the homepage's band, a category's placed ones and a collection's page.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const discoverCollections = defineCatalogue('discoverCollections', {
  en: {
    seeAllLabel: 'See all {count} in {title}',
    seeAll: 'See all {count}',
    bandEyebrow: 'Materials · put together',
    bandTitle: 'Collections',
    styled: 'What suits your style comes first. <link>See your style</link>',
    unstyled: 'Not sure what your style is called? <link>Find it in two minutes</link>',
    inCategory: 'Collections in {category}',
    eyebrowCount: 'Collection · {count}',
    eyebrow: 'Collection',
    empty: 'Nothing in this collection is on sale right now. <link>See all materials</link>.',
  },
  hi: {
    seeAllLabel: '{title} में सभी {count} देखें',
    seeAll: 'सभी {count} देखें',
    bandEyebrow: 'मटीरियल · साथ में चुने हुए',
    bandTitle: 'कलेक्शन',
    styled: 'आपके स्टाइल से मेल खाने वाले पहले आते हैं। <link>अपना स्टाइल देखें</link>',
    unstyled: 'पक्का नहीं कि आपके स्टाइल को क्या कहते हैं? <link>दो मिनट में जानें</link>',
    inCategory: '{category} में कलेक्शन',
    eyebrowCount: 'कलेक्शन · {count}',
    eyebrow: 'कलेक्शन',
    empty: 'इस कलेक्शन में अभी कुछ भी बिक्री पर नहीं है। <link>सभी मटीरियल देखें</link>।',
  },
  kn: {
    seeAllLabel: '{title} ನಲ್ಲಿರುವ ಎಲ್ಲಾ {count} ನೋಡಿ',
    seeAll: 'ಎಲ್ಲಾ {count} ನೋಡಿ',
    bandEyebrow: 'ಸಾಮಗ್ರಿಗಳು · ಒಟ್ಟಿಗೆ ಆಯ್ದವು',
    bandTitle: 'ಕಲೆಕ್ಷನ್‌ಗಳು',
    styled: 'ನಿಮ್ಮ ಸ್ಟೈಲ್‌ಗೆ ಹೊಂದುವವು ಮೊದಲು ಬರುತ್ತವೆ. <link>ನಿಮ್ಮ ಸ್ಟೈಲ್ ನೋಡಿ</link>',
    unstyled:
      'ನಿಮ್ಮ ಸ್ಟೈಲ್ ಅನ್ನು ಏನೆಂದು ಕರೆಯುತ್ತಾರೆ ಎಂದು ಖಚಿತವಿಲ್ಲವೇ? <link>ಎರಡು ನಿಮಿಷದಲ್ಲಿ ಕಂಡುಕೊಳ್ಳಿ</link>',
    inCategory: '{category} ನಲ್ಲಿರುವ ಕಲೆಕ್ಷನ್‌ಗಳು',
    eyebrowCount: 'ಕಲೆಕ್ಷನ್ · {count}',
    eyebrow: 'ಕಲೆಕ್ಷನ್',
    empty: 'ಈ ಕಲೆಕ್ಷನ್‌ನಲ್ಲಿ ಈಗ ಯಾವುದೂ ಮಾರಾಟದಲ್ಲಿಲ್ಲ. <link>ಎಲ್ಲಾ ಸಾಮಗ್ರಿಗಳನ್ನು ನೋಡಿ</link>.',
  },
});
