// What the cart and product pages say after a cart action (lib/storefront/cart.ts), by notice code.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopCartNotices = defineCatalogue('libShopCartNotices', {
  en: {
    added: 'In your cart at this quantity.',
    added_guest: 'In your cart on this device at this quantity. Sign in at checkout to keep it.',
    changed: 'Quantity changed.',
    removed: 'Removed from your cart.',
    swapped: 'Swapped: the alternative is in your cart at the same quantity, priced now.',
    moved: 'The things in your cart on this device are now in your account’s cart.',
    moved_some:
      'Your cart from this device moved to your account, except what is no longer sold there.',
    reordered: 'Added to your cart again, at today’s prices.',
    reordered_some: 'Added to your cart again, except what is no longer sold there.',
    shared_taken: 'The shared cart is in your cart, at today’s prices. Check out when ready.',
    shared_taken_some:
      'The shared cart is in your cart, at today’s prices, except what is not sold for delivery to your place now.',
    board_converted:
      'Your client’s approved things are in your cart at the board’s quantities, priced now.',
    board_converted_some:
      'Your client’s approved things are in your cart at the board’s quantities, priced now, except those named below.',
    boq_carted:
      'Your BOQ’s matched rows are in your cart at its quantities, priced now. Change any line here.',
    reorder_carted:
      'Your reorder is in your cart at its quantities, priced now. Change any line, then check out.',
    guest_full: 'This device keeps up to {max} things in a cart. Sign in to add more.',
    quantity: 'Choose a quantity from 1 to 1,00,000.',
    CART_FULL: 'Your cart is full. Check out what is in it first.',
    NOT_OFFERED: 'No seller offers that for delivery there now.',
    CITY_REQUIRED: 'Choose where to deliver first, in the price box.',
    QUANTITY_INVALID: 'Choose a quantity from 1 to 1,00,000.',
    failed: 'We could not change your cart; try again.',
    buyer_business: 'Priced for your business: trade prices, and invoices in its name.',
    buyer_self: 'Priced for you, at list prices.',
    upstream_added:
      'In your cart, bought for your business at its dealer price. Check out when ready.',
    NOT_A_MEMBER: 'You can buy only for a business you belong to.',
    BUYER_NOT_VERIFIED: 'That business is not verified for trade buying now.',
    coupon_applied: 'Coupon applied. Its discount is in your summary.',
    coupon_refused: 'That coupon does not apply to this cart; the reason is beside it.',
    coupon_saved: 'Coupon saved with your cart; the reason it takes nothing off yet is beside it.',
    coupon_removed: 'Coupon removed.',
    coupon_format: 'A coupon code is 4 to 20 letters and digits. Check it and try again.',
    coupon_sign_in: 'Sign in to use a coupon. Your cart comes with you.',
    coupon_failed: 'We could not check that coupon; try again.',
  },
  hi: {
    added: 'इस मात्रा में आपके कार्ट में है।',
    added_guest:
      'इस डिवाइस पर इस मात्रा में आपके कार्ट में है। इसे रखने के लिए चेकआउट पर साइन इन करें।',
    changed: 'मात्रा बदल दी गई।',
    removed: 'आपके कार्ट से हटा दिया गया।',
    swapped: 'बदल दिया गया: विकल्प उसी मात्रा में आपके कार्ट में है, आज की कीमत पर।',
    moved: 'इस डिवाइस के कार्ट की चीज़ें अब आपके खाते के कार्ट में हैं।',
    moved_some: 'इस डिवाइस का आपका कार्ट आपके खाते में चला गया, सिवाय उसके जो अब वहाँ नहीं बिकता।',
    reordered: 'आज की कीमतों पर फिर से आपके कार्ट में जोड़ दिया गया।',
    reordered_some: 'फिर से आपके कार्ट में जोड़ दिया गया, सिवाय उसके जो अब वहाँ नहीं बिकता।',
    shared_taken:
      'साझा किया गया कार्ट आज की कीमतों पर आपके कार्ट में है। तैयार हों तो चेकआउट करें।',
    shared_taken_some:
      'साझा किया गया कार्ट आज की कीमतों पर आपके कार्ट में है, सिवाय उसके जो अभी आपकी जगह पर डिलीवरी के लिए नहीं बिकता।',
    board_converted:
      'आपके क्लाइंट की मंज़ूर की गई चीज़ें बोर्ड की मात्राओं में, आज की कीमत पर, आपके कार्ट में हैं।',
    board_converted_some:
      'आपके क्लाइंट की मंज़ूर की गई चीज़ें बोर्ड की मात्राओं में, आज की कीमत पर, आपके कार्ट में हैं, सिवाय नीचे बताई गई चीज़ों के।',
    boq_carted:
      'आपके BOQ की मिलान की गई पंक्तियाँ उसकी मात्राओं में, आज की कीमत पर, आपके कार्ट में हैं। यहाँ कोई भी लाइन बदलें।',
    reorder_carted:
      'आपका दोबारा ऑर्डर उसकी मात्राओं में, आज की कीमत पर, आपके कार्ट में है। कोई भी लाइन बदलें, फिर चेकआउट करें।',
    guest_full:
      'यह डिवाइस कार्ट में ज़्यादा से ज़्यादा {max} चीज़ें रखता है। और जोड़ने के लिए साइन इन करें।',
    quantity: '1 से 1,00,000 तक की मात्रा चुनें।',
    CART_FULL: 'आपका कार्ट भर गया है। पहले उसमें रखी चीज़ों का चेकआउट करें।',
    NOT_OFFERED: 'अभी कोई विक्रेता वहाँ डिलीवरी के लिए यह नहीं देता।',
    CITY_REQUIRED: 'पहले कीमत वाले बॉक्स में चुनें कि कहाँ डिलीवर करना है।',
    QUANTITY_INVALID: '1 से 1,00,000 तक की मात्रा चुनें।',
    failed: 'हम आपका कार्ट नहीं बदल सके; फिर से कोशिश करें।',
    buyer_business: 'आपके व्यवसाय के लिए कीमत: ट्रेड कीमतें, और उसके नाम पर इनवॉइस।',
    buyer_self: 'आपके लिए कीमत, सूची कीमतों पर।',
    upstream_added:
      'आपके कार्ट में, आपके व्यवसाय के लिए उसकी डीलर कीमत पर खरीदा गया। तैयार हों तो चेकआउट करें।',
    NOT_A_MEMBER: 'आप सिर्फ़ उसी व्यवसाय के लिए खरीद सकते हैं जिससे आप जुड़े हैं।',
    BUYER_NOT_VERIFIED: 'वह व्यवसाय अभी ट्रेड खरीदारी के लिए सत्यापित नहीं है।',
    coupon_applied: 'कूपन लग गया। उसकी छूट आपके सारांश में है।',
    coupon_refused: 'वह कूपन इस कार्ट पर लागू नहीं होता; कारण उसके पास लिखा है।',
    coupon_saved:
      'कूपन आपके कार्ट के साथ सहेजा गया; वह अभी कुछ कम क्यों नहीं करता, इसका कारण उसके पास लिखा है।',
    coupon_removed: 'कूपन हटा दिया गया।',
    coupon_format: 'कूपन कोड 4 से 20 अक्षरों और अंकों का होता है। जाँचें और फिर से कोशिश करें।',
    coupon_sign_in: 'कूपन इस्तेमाल करने के लिए साइन इन करें। आपका कार्ट आपके साथ रहता है।',
    coupon_failed: 'हम वह कूपन जाँच नहीं सके; फिर से कोशिश करें।',
  },
  kn: {
    added: 'ಈ ಪ್ರಮಾಣದಲ್ಲಿ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿದೆ.',
    added_guest:
      'ಈ ಸಾಧನದಲ್ಲಿ ಈ ಪ್ರಮಾಣದಲ್ಲಿ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿದೆ. ಇದನ್ನು ಉಳಿಸಿಕೊಳ್ಳಲು ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ಸೈನ್ ಇನ್ ಮಾಡಿ.',
    changed: 'ಪ್ರಮಾಣ ಬದಲಾಯಿಸಲಾಗಿದೆ.',
    removed: 'ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಿಂದ ತೆಗೆದುಹಾಕಲಾಗಿದೆ.',
    swapped: 'ಬದಲಾಯಿಸಲಾಗಿದೆ: ಪರ್ಯಾಯವು ಅದೇ ಪ್ರಮಾಣದಲ್ಲಿ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿದೆ, ಇಂದಿನ ಬೆಲೆಯಲ್ಲಿ.',
    moved: 'ಈ ಸಾಧನದ ಕಾರ್ಟ್‌ನಲ್ಲಿದ್ದ ವಸ್ತುಗಳು ಈಗ ನಿಮ್ಮ ಖಾತೆಯ ಕಾರ್ಟ್‌ನಲ್ಲಿವೆ.',
    moved_some:
      'ಈ ಸಾಧನದ ನಿಮ್ಮ ಕಾರ್ಟ್ ನಿಮ್ಮ ಖಾತೆಗೆ ಸರಿಸಲಾಗಿದೆ, ಅಲ್ಲಿ ಇನ್ನು ಮಾರಾಟವಾಗದವುಗಳನ್ನು ಹೊರತುಪಡಿಸಿ.',
    reordered: 'ಇಂದಿನ ಬೆಲೆಗಳಲ್ಲಿ ಮತ್ತೆ ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ ಸೇರಿಸಲಾಗಿದೆ.',
    reordered_some: 'ಮತ್ತೆ ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ ಸೇರಿಸಲಾಗಿದೆ, ಅಲ್ಲಿ ಇನ್ನು ಮಾರಾಟವಾಗದವುಗಳನ್ನು ಹೊರತುಪಡಿಸಿ.',
    shared_taken:
      'ಹಂಚಿಕೊಂಡ ಕಾರ್ಟ್ ಇಂದಿನ ಬೆಲೆಗಳಲ್ಲಿ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿದೆ. ಸಿದ್ಧವಾದಾಗ ಚೆಕ್‌ಔಟ್ ಮಾಡಿ.',
    shared_taken_some:
      'ಹಂಚಿಕೊಂಡ ಕಾರ್ಟ್ ಇಂದಿನ ಬೆಲೆಗಳಲ್ಲಿ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿದೆ, ಈಗ ನಿಮ್ಮ ಸ್ಥಳಕ್ಕೆ ಡೆಲಿವರಿಗಾಗಿ ಮಾರಾಟವಾಗದವುಗಳನ್ನು ಹೊರತುಪಡಿಸಿ.',
    board_converted:
      'ನಿಮ್ಮ ಕ್ಲೈಂಟ್ ಒಪ್ಪಿದ ವಸ್ತುಗಳು ಬೋರ್ಡ್‌ನ ಪ್ರಮಾಣಗಳಲ್ಲಿ, ಇಂದಿನ ಬೆಲೆಯಲ್ಲಿ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿವೆ.',
    board_converted_some:
      'ನಿಮ್ಮ ಕ್ಲೈಂಟ್ ಒಪ್ಪಿದ ವಸ್ತುಗಳು ಬೋರ್ಡ್‌ನ ಪ್ರಮಾಣಗಳಲ್ಲಿ, ಇಂದಿನ ಬೆಲೆಯಲ್ಲಿ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿವೆ, ಕೆಳಗೆ ಹೆಸರಿಸಿದವುಗಳನ್ನು ಹೊರತುಪಡಿಸಿ.',
    boq_carted:
      'ನಿಮ್ಮ BOQ ನ ಹೊಂದಿಕೆಯಾದ ಸಾಲುಗಳು ಅದರ ಪ್ರಮಾಣಗಳಲ್ಲಿ, ಇಂದಿನ ಬೆಲೆಯಲ್ಲಿ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿವೆ. ಇಲ್ಲಿ ಯಾವುದೇ ಸಾಲನ್ನು ಬದಲಾಯಿಸಿ.',
    reorder_carted:
      'ನಿಮ್ಮ ಮರು-ಆರ್ಡರ್ ಅದರ ಪ್ರಮಾಣಗಳಲ್ಲಿ, ಇಂದಿನ ಬೆಲೆಯಲ್ಲಿ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿದೆ. ಯಾವುದೇ ಸಾಲನ್ನು ಬದಲಾಯಿಸಿ, ನಂತರ ಚೆಕ್‌ಔಟ್ ಮಾಡಿ.',
    guest_full:
      'ಈ ಸಾಧನವು ಕಾರ್ಟ್‌ನಲ್ಲಿ ಗರಿಷ್ಠ {max} ವಸ್ತುಗಳನ್ನು ಇಡುತ್ತದೆ. ಇನ್ನಷ್ಟು ಸೇರಿಸಲು ಸೈನ್ ಇನ್ ಮಾಡಿ.',
    quantity: '1 ರಿಂದ 1,00,000 ವರೆಗಿನ ಪ್ರಮಾಣ ಆರಿಸಿ.',
    CART_FULL: 'ನಿಮ್ಮ ಕಾರ್ಟ್ ತುಂಬಿದೆ. ಮೊದಲು ಅದರಲ್ಲಿರುವುದನ್ನು ಚೆಕ್‌ಔಟ್ ಮಾಡಿ.',
    NOT_OFFERED: 'ಈಗ ಯಾವುದೇ ಮಾರಾಟಗಾರರು ಅಲ್ಲಿಗೆ ಡೆಲಿವರಿಗಾಗಿ ಇದನ್ನು ನೀಡುತ್ತಿಲ್ಲ.',
    CITY_REQUIRED: 'ಮೊದಲು ಬೆಲೆ ಪೆಟ್ಟಿಗೆಯಲ್ಲಿ ಎಲ್ಲಿಗೆ ತಲುಪಿಸಬೇಕು ಎಂದು ಆರಿಸಿ.',
    QUANTITY_INVALID: '1 ರಿಂದ 1,00,000 ವರೆಗಿನ ಪ್ರಮಾಣ ಆರಿಸಿ.',
    failed: 'ನಿಮ್ಮ ಕಾರ್ಟ್ ಬದಲಾಯಿಸಲು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    buyer_business: 'ನಿಮ್ಮ ವ್ಯಾಪಾರಕ್ಕೆ ಬೆಲೆ: ಟ್ರೇಡ್ ಬೆಲೆಗಳು, ಮತ್ತು ಅದರ ಹೆಸರಿನಲ್ಲಿ ಇನ್‌ವಾಯ್ಸ್‌ಗಳು.',
    buyer_self: 'ನಿಮಗೆ ಬೆಲೆ, ಪಟ್ಟಿ ಬೆಲೆಗಳಲ್ಲಿ.',
    upstream_added:
      'ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿದೆ, ನಿಮ್ಮ ವ್ಯಾಪಾರಕ್ಕಾಗಿ ಅದರ ಡೀಲರ್ ಬೆಲೆಯಲ್ಲಿ ಖರೀದಿಸಲಾಗಿದೆ. ಸಿದ್ಧವಾದಾಗ ಚೆಕ್‌ಔಟ್ ಮಾಡಿ.',
    NOT_A_MEMBER: 'ನೀವು ಸದಸ್ಯರಾಗಿರುವ ವ್ಯಾಪಾರಕ್ಕೆ ಮಾತ್ರ ಖರೀದಿಸಬಹುದು.',
    BUYER_NOT_VERIFIED: 'ಆ ವ್ಯಾಪಾರವು ಈಗ ಟ್ರೇಡ್ ಖರೀದಿಗೆ ಪರಿಶೀಲಿಸಲ್ಪಟ್ಟಿಲ್ಲ.',
    coupon_applied: 'ಕೂಪನ್ ಅನ್ವಯಿಸಲಾಗಿದೆ. ಅದರ ರಿಯಾಯಿತಿ ನಿಮ್ಮ ಸಾರಾಂಶದಲ್ಲಿದೆ.',
    coupon_refused: 'ಆ ಕೂಪನ್ ಈ ಕಾರ್ಟ್‌ಗೆ ಅನ್ವಯಿಸುವುದಿಲ್ಲ; ಕಾರಣ ಅದರ ಪಕ್ಕದಲ್ಲಿದೆ.',
    coupon_saved:
      'ಕೂಪನ್ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನೊಂದಿಗೆ ಉಳಿಸಲಾಗಿದೆ; ಅದು ಇನ್ನೂ ಏನನ್ನೂ ಕಡಿಮೆ ಮಾಡದಿರಲು ಕಾರಣ ಅದರ ಪಕ್ಕದಲ್ಲಿದೆ.',
    coupon_removed: 'ಕೂಪನ್ ತೆಗೆದುಹಾಕಲಾಗಿದೆ.',
    coupon_format: 'ಕೂಪನ್ ಕೋಡ್ 4 ರಿಂದ 20 ಅಕ್ಷರಗಳು ಮತ್ತು ಅಂಕೆಗಳು. ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    coupon_sign_in: 'ಕೂಪನ್ ಬಳಸಲು ಸೈನ್ ಇನ್ ಮಾಡಿ. ನಿಮ್ಮ ಕಾರ್ಟ್ ನಿಮ್ಮೊಂದಿಗೆ ಬರುತ್ತದೆ.',
    coupon_failed: 'ಆ ಕೂಪನ್ ಪರಿಶೀಲಿಸಲು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  },
});
