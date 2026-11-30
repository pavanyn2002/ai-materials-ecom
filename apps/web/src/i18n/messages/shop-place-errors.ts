// What the place form (city and PIN code) comes back with (`?place=`), by its code.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const shopPlaceErrors = defineCatalogue('shopPlaceErrors', {
  en: {
    place_city: 'Choose one of the cities we deliver in.',
    place_pincode: 'Give a 6-digit PIN code, or leave it empty.',
  },
  hi: {
    place_city: 'उन शहरों में से एक चुनें जहाँ हम डिलीवरी करते हैं।',
    place_pincode: '6 अंकों का PIN कोड दें, या इसे खाली छोड़ दें।',
  },
  kn: {
    place_city: 'ನಾವು ತಲುಪಿಸುವ ನಗರಗಳಲ್ಲಿ ಒಂದನ್ನು ಆರಿಸಿ.',
    place_pincode: '6 ಅಂಕಿಯ PIN ಕೋಡ್ ನೀಡಿ, ಅಥವಾ ಅದನ್ನು ಖಾಲಿ ಬಿಡಿ.',
  },
});
