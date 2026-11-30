// Scheduled reorders as the buyer sees them (components/account/reorder-view.tsx): the schedule's
// fields, the list, the lines priced now and the actions.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const ordersReorderView = defineCatalogue('ordersReorderView', {
  en: {
    nameIt: 'Name it',
    namePlaceholder: 'Site consumables',
    whenBack: 'When it comes back',
    everyFewWeeks: 'Every few weeks',
    everyHowMany: 'Every how many weeks (1 to {max})',
    onceMonth: 'Once a month',
    whichDay: 'On which day of the month (1 to {max})',
    items: '{n, plural, one {# item} other {# items}}',
    noneTitle: 'No reorders yet',
    noneBody:
      'Save the materials a site keeps needing: on its day we price them again and tell you, and you put them in your cart in one step. Nothing is paid until you check out.',
    listLabel: 'Reorders',
    nextOn: 'next on {date}',
    pricedCaption:
      'Priced now in {city}, without delivery: {n, plural, one {# item} other {# items}} can be bought',
    pricedCaptionSome:
      'Priced now in {city}, without delivery: {n, plural, one {# item} other {# items}} can be bought, {unavailable} cannot',
    item: 'Item',
    quantity: 'Quantity',
    beforeGst: 'Before GST',
    amount: 'Amount',
    noLongerOnSale: 'No longer on sale',
    sku: 'SKU {sku}',
    tradePrice: 'trade price, {percent}% off',
    cannotBuy: 'cannot be bought now; it stays out of the cart',
    whatCanBeBought: 'What can be bought',
    whatNext: 'What next',
    addToCart: 'Add to cart',
    addToCartHint:
      'Its items go in your cart at these quantities, priced now; you check out and pay as usual.',
    changeSummary: 'Change the name or schedule',
    saveChanges: 'Save the changes',
    pause: 'Pause it',
    resume: 'Resume it',
    endSummary: 'End it',
    endHint:
      'An ended reorder cannot be resumed: nothing more is offered from it, and to start again you make a new one. Pausing keeps it.',
    endForGood: 'End the reorder for good',
  },
  hi: {
    nameIt: 'इसे नाम दें',
    namePlaceholder: 'साइट का रोज़ का सामान',
    whenBack: 'यह फिर कब आए',
    everyFewWeeks: 'हर कुछ हफ़्तों में',
    everyHowMany: 'कितने हफ़्तों में एक बार (1 से {max})',
    onceMonth: 'महीने में एक बार',
    whichDay: 'महीने की किस तारीख को (1 से {max})',
    items: '{n, plural, one {# सामान} other {# सामान}}',
    noneTitle: 'अभी कोई रीऑर्डर नहीं',
    noneBody:
      'साइट को बार-बार चाहिए होने वाला सामान सहेजें: तय दिन पर हम उसकी कीमत फिर से लगाकर आपको बताते हैं, और आप एक ही कदम में उसे अपने कार्ट में डालते हैं। चेकआउट करने तक कुछ नहीं चुकाया जाता।',
    listLabel: 'रीऑर्डर',
    nextOn: 'अगली बार {date} को',
    pricedCaption:
      '{city} में अभी की कीमत, डिलीवरी के बिना: {n, plural, one {# सामान} other {# सामान}} खरीदे जा सकते हैं',
    pricedCaptionSome:
      '{city} में अभी की कीमत, डिलीवरी के बिना: {n, plural, one {# सामान} other {# सामान}} खरीदे जा सकते हैं, {unavailable} नहीं',
    item: 'सामान',
    quantity: 'मात्रा',
    beforeGst: 'GST से पहले',
    amount: 'रकम',
    noLongerOnSale: 'अब बिक्री पर नहीं',
    sku: 'SKU {sku}',
    tradePrice: 'ट्रेड कीमत, {percent}% छूट',
    cannotBuy: 'अभी खरीदा नहीं जा सकता; यह कार्ट से बाहर रहता है',
    whatCanBeBought: 'जो खरीदा जा सकता है',
    whatNext: 'आगे क्या',
    addToCart: 'कार्ट में डालें',
    addToCartHint:
      'इसका सामान इन्हीं मात्राओं में, अभी की कीमत पर आपके कार्ट में जाता है; आप हमेशा की तरह चेकआउट करके चुकाते हैं।',
    changeSummary: 'नाम या समय-सारणी बदलें',
    saveChanges: 'बदलाव सहेजें',
    pause: 'इसे रोकें',
    resume: 'इसे फिर शुरू करें',
    endSummary: 'इसे खत्म करें',
    endHint:
      'खत्म किया गया रीऑर्डर फिर शुरू नहीं हो सकता: उससे आगे कुछ नहीं दिया जाता, और फिर से शुरू करने के लिए आप नया बनाते हैं। रोकने पर यह बना रहता है।',
    endForGood: 'रीऑर्डर हमेशा के लिए खत्म करें',
  },
  kn: {
    nameIt: 'ಇದಕ್ಕೆ ಹೆಸರು ಕೊಡಿ',
    namePlaceholder: 'ಸೈಟ್‌ನ ದಿನಬಳಕೆ ವಸ್ತುಗಳು',
    whenBack: 'ಇದು ಮತ್ತೆ ಯಾವಾಗ ಬರಬೇಕು',
    everyFewWeeks: 'ಕೆಲವು ವಾರಗಳಿಗೊಮ್ಮೆ',
    everyHowMany: 'ಎಷ್ಟು ವಾರಗಳಿಗೊಮ್ಮೆ (1 ರಿಂದ {max})',
    onceMonth: 'ತಿಂಗಳಿಗೊಮ್ಮೆ',
    whichDay: 'ತಿಂಗಳ ಯಾವ ದಿನ (1 ರಿಂದ {max})',
    items: '{n, plural, one {# ವಸ್ತು} other {# ವಸ್ತುಗಳು}}',
    noneTitle: 'ಇನ್ನೂ ಯಾವ ಮರು-ಆರ್ಡರ್ ಇಲ್ಲ',
    noneBody:
      'ಸೈಟ್‌ಗೆ ಮತ್ತೆ ಮತ್ತೆ ಬೇಕಾಗುವ ಸಾಮಗ್ರಿಗಳನ್ನು ಉಳಿಸಿ: ಆ ದಿನ ನಾವು ಅವುಗಳ ಬೆಲೆಯನ್ನು ಮತ್ತೆ ಲೆಕ್ಕಹಾಕಿ ನಿಮಗೆ ತಿಳಿಸುತ್ತೇವೆ, ಮತ್ತು ನೀವು ಒಂದೇ ಹೆಜ್ಜೆಯಲ್ಲಿ ಅವನ್ನು ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ ಹಾಕುತ್ತೀರಿ. ನೀವು ಚೆಕ್‌ಔಟ್ ಮಾಡುವವರೆಗೆ ಏನನ್ನೂ ಪಾವತಿಸುವುದಿಲ್ಲ.',
    listLabel: 'ಮರು-ಆರ್ಡರ್‌ಗಳು',
    nextOn: 'ಮುಂದಿನದು {date} ರಂದು',
    pricedCaption:
      '{city} ನಲ್ಲಿ ಈಗಿನ ಬೆಲೆ, ಡೆಲಿವರಿ ಇಲ್ಲದೆ: {n, plural, one {# ವಸ್ತು} other {# ವಸ್ತುಗಳು}} ಖರೀದಿಸಬಹುದು',
    pricedCaptionSome:
      '{city} ನಲ್ಲಿ ಈಗಿನ ಬೆಲೆ, ಡೆಲಿವರಿ ಇಲ್ಲದೆ: {n, plural, one {# ವಸ್ತು} other {# ವಸ್ತುಗಳು}} ಖರೀದಿಸಬಹುದು, {unavailable} ಸಾಧ್ಯವಿಲ್ಲ',
    item: 'ವಸ್ತು',
    quantity: 'ಪ್ರಮಾಣ',
    beforeGst: 'GST ಮೊದಲು',
    amount: 'ಮೊತ್ತ',
    noLongerOnSale: 'ಇನ್ನು ಮಾರಾಟದಲ್ಲಿಲ್ಲ',
    sku: 'SKU {sku}',
    tradePrice: 'ಟ್ರೇಡ್ ಬೆಲೆ, {percent}% ರಿಯಾಯಿತಿ',
    cannotBuy: 'ಈಗ ಖರೀದಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ; ಇದು ಕಾರ್ಟ್‌ನಿಂದ ಹೊರಗಿರುತ್ತದೆ',
    whatCanBeBought: 'ಖರೀದಿಸಬಹುದಾದದ್ದು',
    whatNext: 'ಮುಂದೇನು',
    addToCart: 'ಕಾರ್ಟ್‌ಗೆ ಸೇರಿಸಿ',
    addToCartHint:
      'ಇದರ ವಸ್ತುಗಳು ಇದೇ ಪ್ರಮಾಣದಲ್ಲಿ, ಈಗಿನ ಬೆಲೆಯಲ್ಲಿ ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ ಹೋಗುತ್ತವೆ; ನೀವು ಎಂದಿನಂತೆ ಚೆಕ್‌ಔಟ್ ಮಾಡಿ ಪಾವತಿಸುತ್ತೀರಿ.',
    changeSummary: 'ಹೆಸರು ಅಥವಾ ವೇಳಾಪಟ್ಟಿ ಬದಲಾಯಿಸಿ',
    saveChanges: 'ಬದಲಾವಣೆಗಳನ್ನು ಉಳಿಸಿ',
    pause: 'ಇದನ್ನು ನಿಲ್ಲಿಸಿ',
    resume: 'ಇದನ್ನು ಮತ್ತೆ ಆರಂಭಿಸಿ',
    endSummary: 'ಇದನ್ನು ಕೊನೆಗೊಳಿಸಿ',
    endHint:
      'ಕೊನೆಗೊಳಿಸಿದ ಮರು-ಆರ್ಡರ್ ಮತ್ತೆ ಆರಂಭಿಸಲು ಆಗುವುದಿಲ್ಲ: ಅದರಿಂದ ಇನ್ನು ಏನೂ ನೀಡಲಾಗುವುದಿಲ್ಲ, ಮತ್ತೆ ಆರಂಭಿಸಲು ನೀವು ಹೊಸದನ್ನು ಮಾಡಬೇಕು. ನಿಲ್ಲಿಸಿದರೆ ಅದು ಉಳಿಯುತ್ತದೆ.',
    endForGood: 'ಮರು-ಆರ್ಡರ್ ಅನ್ನು ಶಾಶ್ವತವಾಗಿ ಕೊನೆಗೊಳಿಸಿ',
  },
});
