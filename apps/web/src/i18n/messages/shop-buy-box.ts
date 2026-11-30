// The product page's buy box and its "Add to cart": the price, delivery, the place and other sellers.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const shopBuyBox = defineCatalogue('shopBuyBox', {
  en: {
    notOnline: 'This cannot be bought online yet. Call us on <call>{phone}</call> to order it.',
    inclusive: 'Inclusive of all taxes ({rate})',
    mrp: 'MRP <s>{mrp}</s>',
    mrpDeclared: 'MRP {mrp}, inclusive of all taxes',
    priorLowest:
      'Lowest earlier price in the last {days, plural, =1 {day} other {# days}}: <s>{price}</s>',
    lineTotal: '{quantity}: <b>{total}</b>, of which GST {gst}',
    priceAndDelivery: 'Price and delivery',
    unavailable:
      'Prices are unavailable for a moment. Refresh to try again, or call us on <call>{phone}</call>.',
    notSoldThere: 'Not sold for delivery to {where} in that quantity yet.',
    opensSoon: 'Buying online opens soon. To order now, call <call>{phone}</call>.',
    quantity: 'Quantity',
    quantityUnit: 'Quantity ({unit})',
    update: 'Update',
    city: 'City',
    pincode: 'Deliver to PIN code',
    checkDelivery: 'Check delivery',
    moreSellers: '{n, plural, =1 {One more seller} other {# more sellers}}',
    notOnlineShort: 'Not online yet',
    rank: 'Sellers are in our published order: <link>how we rank</link>.',
    addToCart: 'Add {quantity} to cart',
    viewCart: 'View cart',
  },
  hi: {
    notOnline:
      'इसे अभी ऑनलाइन नहीं खरीदा जा सकता। ऑर्डर करने के लिए हमें <call>{phone}</call> पर कॉल करें।',
    inclusive: 'सभी टैक्स शामिल ({rate})',
    mrp: 'MRP <s>{mrp}</s>',
    mrpDeclared: 'MRP {mrp}, सभी टैक्स शामिल',
    priorLowest:
      'पिछले {days, plural, =1 {एक दिन} other {# दिनों}} में पहले की सबसे कम कीमत: <s>{price}</s>',
    lineTotal: '{quantity}: <b>{total}</b>, जिसमें GST {gst} है',
    priceAndDelivery: 'कीमत और डिलीवरी',
    unavailable:
      'कीमतें अभी कुछ देर के लिए उपलब्ध नहीं हैं। फिर से कोशिश करने के लिए पेज रीफ़्रेश करें, या हमें <call>{phone}</call> पर कॉल करें।',
    notSoldThere: '{where} पर इस मात्रा में डिलीवरी के लिए अभी नहीं बिकता।',
    opensSoon:
      'ऑनलाइन खरीदारी जल्द शुरू होगी। अभी ऑर्डर करने के लिए <call>{phone}</call> पर कॉल करें।',
    quantity: 'मात्रा',
    quantityUnit: 'मात्रा ({unit})',
    update: 'अपडेट करें',
    city: 'शहर',
    pincode: 'इस PIN कोड पर डिलीवरी',
    checkDelivery: 'डिलीवरी जाँचें',
    moreSellers: '{n, plural, =1 {एक और विक्रेता} other {# और विक्रेता}}',
    notOnlineShort: 'अभी ऑनलाइन नहीं',
    rank: 'विक्रेता हमारे प्रकाशित क्रम में हैं: <link>हम क्रम कैसे तय करते हैं</link>।',
    addToCart: '{quantity} कार्ट में डालें',
    viewCart: 'कार्ट देखें',
  },
  kn: {
    notOnline:
      'ಇದನ್ನು ಇನ್ನೂ ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಖರೀದಿಸಲಾಗುವುದಿಲ್ಲ. ಆರ್ಡರ್ ಮಾಡಲು ನಮಗೆ <call>{phone}</call> ಗೆ ಕರೆ ಮಾಡಿ.',
    inclusive: 'ಎಲ್ಲಾ ತೆರಿಗೆಗಳು ಸೇರಿ ({rate})',
    mrp: 'MRP <s>{mrp}</s>',
    mrpDeclared: 'MRP {mrp}, ಎಲ್ಲಾ ತೆರಿಗೆಗಳು ಸೇರಿ',
    priorLowest:
      'ಕಳೆದ {days, plural, =1 {ಒಂದು ದಿನದಲ್ಲಿ} other {# ದಿನಗಳಲ್ಲಿ}} ಹಿಂದಿನ ಅತ್ಯಂತ ಕಡಿಮೆ ಬೆಲೆ: <s>{price}</s>',
    lineTotal: '{quantity}: <b>{total}</b>, ಇದರಲ್ಲಿ GST {gst}',
    priceAndDelivery: 'ಬೆಲೆ ಮತ್ತು ತಲುಪಿಸುವಿಕೆ',
    unavailable:
      'ಬೆಲೆಗಳು ಸ್ವಲ್ಪ ಹೊತ್ತು ಲಭ್ಯವಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಲು ಪುಟವನ್ನು ರಿಫ್ರೆಶ್ ಮಾಡಿ, ಅಥವಾ ನಮಗೆ <call>{phone}</call> ಗೆ ಕರೆ ಮಾಡಿ.',
    notSoldThere: '{where} ಗೆ ಈ ಪ್ರಮಾಣದಲ್ಲಿ ತಲುಪಿಸಲು ಇನ್ನೂ ಮಾರಾಟವಿಲ್ಲ.',
    opensSoon:
      'ಆನ್‌ಲೈನ್ ಖರೀದಿ ಶೀಘ್ರದಲ್ಲೇ ಆರಂಭವಾಗುತ್ತದೆ. ಈಗ ಆರ್ಡರ್ ಮಾಡಲು <call>{phone}</call> ಗೆ ಕರೆ ಮಾಡಿ.',
    quantity: 'ಪ್ರಮಾಣ',
    quantityUnit: 'ಪ್ರಮಾಣ ({unit})',
    update: 'ನವೀಕರಿಸಿ',
    city: 'ನಗರ',
    pincode: 'ಈ PIN ಕೋಡ್‌ಗೆ ತಲುಪಿಸಿ',
    checkDelivery: 'ತಲುಪಿಸುವಿಕೆ ಪರಿಶೀಲಿಸಿ',
    moreSellers: '{n, plural, =1 {ಇನ್ನೊಬ್ಬ ಮಾರಾಟಗಾರರು} other {ಇನ್ನೂ # ಮಾರಾಟಗಾರರು}}',
    notOnlineShort: 'ಇನ್ನೂ ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಇಲ್ಲ',
    rank: 'ಮಾರಾಟಗಾರರು ನಮ್ಮ ಪ್ರಕಟಿತ ಕ್ರಮದಲ್ಲಿದ್ದಾರೆ: <link>ನಾವು ಹೇಗೆ ಕ್ರಮಗೊಳಿಸುತ್ತೇವೆ</link>.',
    addToCart: '{quantity} ಕಾರ್ಟ್‌ಗೆ ಸೇರಿಸಿ',
    viewCart: 'ಕಾರ್ಟ್ ನೋಡಿ',
  },
});
