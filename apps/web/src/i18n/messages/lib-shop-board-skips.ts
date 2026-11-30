// Why converting a client board left an approved thing out of the cart (client-boards.ts), by code.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopBoardSkips = defineCatalogue('libShopBoardSkips', {
  en: {
    needs_variant: 'save a size or finish from its product page to the board first',
    needs_quantity: 'give it a quantity on the board first',
    variant_unavailable: 'that size or finish is no longer on sale',
    CART_FULL: 'your cart is full',
    NOT_OFFERED: 'no seller offers it for delivery to the link’s place now',
    failed: 'it could not be added; try again',
  },
  hi: {
    needs_variant: 'पहले इसके उत्पाद पेज से कोई साइज़ या फ़िनिश बोर्ड पर सहेजें',
    needs_quantity: 'पहले बोर्ड पर इसकी मात्रा दें',
    variant_unavailable: 'वह साइज़ या फ़िनिश अब बिक्री पर नहीं है',
    CART_FULL: 'आपका कार्ट भर गया है',
    NOT_OFFERED: 'अभी कोई विक्रेता इसे लिंक की जगह पर डिलीवरी के लिए नहीं देता',
    failed: 'इसे जोड़ा नहीं जा सका; फिर से कोशिश करें',
  },
  kn: {
    needs_variant: 'ಮೊದಲು ಅದರ ಉತ್ಪನ್ನ ಪುಟದಿಂದ ಒಂದು ಗಾತ್ರ ಅಥವಾ ಫಿನಿಶ್ ಅನ್ನು ಬೋರ್ಡ್‌ಗೆ ಉಳಿಸಿ',
    needs_quantity: 'ಮೊದಲು ಬೋರ್ಡ್‌ನಲ್ಲಿ ಅದಕ್ಕೆ ಪ್ರಮಾಣ ನೀಡಿ',
    variant_unavailable: 'ಆ ಗಾತ್ರ ಅಥವಾ ಫಿನಿಶ್ ಇನ್ನು ಮಾರಾಟಕ್ಕಿಲ್ಲ',
    CART_FULL: 'ನಿಮ್ಮ ಕಾರ್ಟ್ ತುಂಬಿದೆ',
    NOT_OFFERED: 'ಈಗ ಯಾವುದೇ ಮಾರಾಟಗಾರರು ಲಿಂಕ್‌ನ ಸ್ಥಳಕ್ಕೆ ಡೆಲಿವರಿಗಾಗಿ ಇದನ್ನು ನೀಡುತ್ತಿಲ್ಲ',
    failed: 'ಇದನ್ನು ಸೇರಿಸಲು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ',
  },
});
