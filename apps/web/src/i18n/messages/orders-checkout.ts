// The shop's checkout (app/account/checkout): where to deliver, each seller's part, store pickup,
// the totals, who takes the goods and how to pay.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const ordersCheckout = defineCatalogue('ordersCheckout', {
  en: {
    metaTitle: 'Checkout',
    stepCart: 'Cart',
    stepWhere: 'Where to deliver',
    stepPay: 'Check and pay',
    stepsLabel: 'Checkout steps',
    deliveryFreight: '{delivery} Delivery {amount} with GST.',
    commitmentOrigin: 'Ships from {city} {pincode}.',
    commitmentTotals:
      'This supplier’s part: goods {goods}, GST on them {gst}, delivery with GST {freight}; {total} in all.',
    noLongerOnSale: 'No longer on sale',
    skuOrdered: 'SKU {sku} · {n} ordered',
    collectTitle: 'Collect from the store instead?',
    collectLegend: 'Collect these yourself, with no delivery charge',
    sellerGoods: '{seller}’s goods, from its store',
    thisSellerGoods: 'This seller’s goods, from its store',
    codeHint:
      'When the seller has it ready we send you a code; give it at their counter to collect.',
    updateHow: 'Update how I get it',
    cart: 'Cart',
    title: 'Checkout',
    waitingYou: 'Waiting for you',
    waitingTitle: 'An order of {amount} is waiting for payment',
    waitingBody:
      'Pay it to place the order. If you leave it, it lapses by {when}, nothing is taken, and its items wait in your cart for a new checkout.',
    pay: 'Pay {amount}',
    cartUnavailable: 'Your cart is unavailable for a moment; refresh to try again.',
    addressesUnavailable:
      'Your saved addresses are unavailable for a moment; refresh to try again, or give the address below.',
    whereTitle: 'Where should it be delivered?',
    yourAddresses: 'Your addresses',
    newAddressBelow: 'A new address (below)',
    orNewAddress: 'Or a new address',
    theAddress: 'The address',
    deliverHere: 'Deliver here',
    manageAddresses: 'Manage your addresses',
    businessSites: 'Or deliver to a site of {business}',
    siteNote:
      'A site of the business: the order is delivered to the address the business keeps for it.',
    deliveringTo: 'Delivering to',
    change: 'Change',
    buyingFor:
      'Buying for <b>{name}</b>: the sellers’ tax invoices are made out to it. <link>Change</link>',
    buyingForGstin:
      'Buying for <b>{name}</b>, GSTIN {gstin}: the sellers’ tax invoices are made out to it. <link>Change</link>',
    chooseInCart: 'Choose in your cart',
    contactPayTitle: 'Contact and payment',
    goodsBeforeGst: 'Goods before GST',
    gstOnGoods: 'GST on the goods',
    leviesOnGoods: 'Other levies on the goods',
    deliveryWithGst: 'Delivery with GST',
    total: 'Total',
    installationWithGst: 'Installation with GST',
    installationFee: '{brand}’s platform fee on installation, with GST',
    youPay: 'You pay',
    toPay: 'To pay',
    discountNote:
      'The discount is {brand}’s: each seller’s tax invoice shows the full price, and {brand} pays them the difference.',
    couponNothing:
      'Your coupon {code} takes nothing off: {reason} <link>Change it in your cart</link>',
    whoTakes: 'Who takes the goods',
    theirMobile: 'Their mobile number',
    floorLift: 'Floor and lift (optional)',
    noteLabel: 'A note for the carrier and sellers (optional)',
    notePlaceholder: 'Gate, landmark, timing',
    forClient: 'For which client (optional)',
    forProject: 'For which project (optional)',
    howYouPay: 'How you pay',
    payNow:
      '{amount} now: card, UPI, net banking, EMI with interest or pay-later on the payment page',
    noCostEmi: 'No-cost EMI on a {issuer} card: {plan}',
    tradeCredit:
      'Trade credit from {lender} ({amount} left to use): the lender pays this order for your business, and your business repays the lender on its terms',
    creditShort: 'Your business’s trade credit has {amount} left to use, less than this order.',
    bankOffers: 'Bank offers on the payment page: {offers}.',
    holdHint:
      'You pay once into a hold. Each seller is paid 7 days after their delivery; until then you can return what is wrong, with photos.',
    placeAndPay: 'Place the order and pay',
    // TD-16 (partial-payments.md §6): a deposit now and each seller's balance later.
    depositChoice: 'Pay a deposit of {percent}% now, the rest later',
    depositHint:
      'On each seller’s part of {min} or more; a smaller part is paid whole now. You pay each balance from the order’s page.',
    depositDueBeforeDispatch:
      'Each balance is due before the seller dispatches, within {days} days.',
    depositDueOnDelivery: 'Each balance is due within {days} days of delivery.',
    blockedInstallation:
      'An installation above cannot be booked at this address. Remove it, or choose another address. Fix it in your <link>cart</link> or choose another address.',
    blockedDelivery:
      'Something above cannot be delivered to this address as it is. Fix it in your <link>cart</link> or choose another address.',
  },
  hi: {
    metaTitle: 'चेकआउट',
    stepCart: 'कार्ट',
    stepWhere: 'कहाँ डिलीवर करें',
    stepPay: 'जाँचें और चुकाएँ',
    stepsLabel: 'चेकआउट के चरण',
    deliveryFreight: '{delivery} डिलीवरी {amount}, GST सहित।',
    commitmentOrigin: '{city} {pincode} से भेजा जाएगा।',
    commitmentTotals:
      'इस आपूर्तिकर्ता का हिस्सा: माल {goods}, उस पर GST {gst}, GST सहित डिलीवरी {freight}; कुल {total}।',
    noLongerOnSale: 'अब बिक्री पर नहीं',
    skuOrdered: 'SKU {sku} · {n} ऑर्डर किए',
    collectTitle: 'इसके बजाय स्टोर से लेंगे?',
    collectLegend: 'ये खुद ले जाएँ, बिना डिलीवरी शुल्क के',
    sellerGoods: '{seller} का सामान, उसके स्टोर से',
    thisSellerGoods: 'इस विक्रेता का सामान, उसके स्टोर से',
    codeHint:
      'जब विक्रेता इसे तैयार कर लेता है, हम आपको एक कोड भेजते हैं; लेने के लिए इसे उनके काउंटर पर दें।',
    updateHow: 'मैं इसे कैसे लूँगा, यह अपडेट करें',
    cart: 'कार्ट',
    title: 'चेकआउट',
    waitingYou: 'आपकी प्रतीक्षा',
    waitingTitle: '{amount} का एक ऑर्डर भुगतान की प्रतीक्षा में है',
    waitingBody:
      'ऑर्डर देने के लिए इसे चुकाएँ। अगर आप इसे छोड़ देते हैं, तो यह {when} तक खत्म हो जाता है, कुछ नहीं लिया जाता, और इसका सामान नए चेकआउट के लिए आपके कार्ट में रहता है।',
    pay: '{amount} चुकाएँ',
    cartUnavailable:
      'आपका कार्ट कुछ देर के लिए उपलब्ध नहीं है; फिर से कोशिश करने के लिए रीफ़्रेश करें।',
    addressesUnavailable:
      'आपके सहेजे हुए पते कुछ देर के लिए उपलब्ध नहीं हैं; फिर से कोशिश करने के लिए रीफ़्रेश करें, या नीचे पता दें।',
    whereTitle: 'इसे कहाँ डिलीवर करें?',
    yourAddresses: 'आपके पते',
    newAddressBelow: 'नया पता (नीचे)',
    orNewAddress: 'या नया पता',
    theAddress: 'पता',
    deliverHere: 'यहाँ डिलीवर करें',
    manageAddresses: 'अपने पते संभालें',
    businessSites: 'या {business} की किसी साइट पर डिलीवर करें',
    siteNote: 'व्यवसाय की साइट: ऑर्डर उस पते पर डिलीवर होगा जो व्यवसाय ने इस साइट के लिए रखा है।',
    deliveringTo: 'यहाँ डिलीवर हो रहा है',
    change: 'बदलें',
    buyingFor:
      '<b>{name}</b> के लिए खरीद रहे हैं: विक्रेताओं के टैक्स इनवॉइस इसी के नाम बनते हैं। <link>बदलें</link>',
    buyingForGstin:
      '<b>{name}</b>, GSTIN {gstin} के लिए खरीद रहे हैं: विक्रेताओं के टैक्स इनवॉइस इसी के नाम बनते हैं। <link>बदलें</link>',
    chooseInCart: 'अपने कार्ट में चुनें',
    contactPayTitle: 'संपर्क और भुगतान',
    goodsBeforeGst: 'सामान, GST से पहले',
    gstOnGoods: 'सामान पर GST',
    leviesOnGoods: 'सामान पर अन्य शुल्क',
    deliveryWithGst: 'डिलीवरी, GST सहित',
    total: 'कुल',
    installationWithGst: 'इंस्टॉलेशन, GST सहित',
    installationFee: 'इंस्टॉलेशन पर {brand} का प्लेटफ़ॉर्म शुल्क, GST सहित',
    youPay: 'आप चुकाते हैं',
    toPay: 'चुकाना है',
    discountNote:
      'यह छूट {brand} की है: हर विक्रेता के टैक्स इनवॉइस में पूरी कीमत दिखती है, और {brand} उन्हें अंतर चुकाता है।',
    couponNothing:
      'आपका कूपन {code} कुछ कम नहीं करता: {reason} <link>इसे अपने कार्ट में बदलें</link>',
    whoTakes: 'सामान कौन लेगा',
    theirMobile: 'उनका मोबाइल नंबर',
    floorLift: 'मंज़िल और लिफ़्ट (वैकल्पिक)',
    noteLabel: 'कूरियर और विक्रेताओं के लिए नोट (वैकल्पिक)',
    notePlaceholder: 'गेट, लैंडमार्क, समय',
    forClient: 'किस क्लाइंट के लिए (वैकल्पिक)',
    forProject: 'किस प्रोजेक्ट के लिए (वैकल्पिक)',
    howYouPay: 'आप कैसे चुकाएँगे',
    payNow:
      'अभी {amount}: भुगतान के पेज पर कार्ड, UPI, नेट बैंकिंग, ब्याज वाली EMI या बाद में भुगतान',
    noCostEmi: '{issuer} कार्ड पर नो-कॉस्ट EMI: {plan}',
    tradeCredit:
      '{lender} से ट्रेड क्रेडिट (इस्तेमाल के लिए {amount} बाकी): ऋणदाता आपके व्यवसाय के लिए यह ऑर्डर चुकाता है, और आपका व्यवसाय अपनी शर्तों पर ऋणदाता को लौटाता है',
    creditShort:
      'आपके व्यवसाय के ट्रेड क्रेडिट में इस्तेमाल के लिए {amount} बाकी हैं, जो इस ऑर्डर से कम है।',
    bankOffers: 'भुगतान के पेज पर बैंक ऑफ़र: {offers}।',
    holdHint:
      'आप एक बार होल्ड में भुगतान करते हैं। हर विक्रेता को उसकी डिलीवरी के 7 दिन बाद भुगतान होता है; तब तक आप फ़ोटो के साथ गलत सामान लौटा सकते हैं।',
    placeAndPay: 'ऑर्डर दें और चुकाएँ',
    depositChoice: 'अभी {percent}% अग्रिम चुकाएँ, बाकी बाद में',
    depositHint:
      '{min} या उससे अधिक के हर विक्रेता के हिस्से पर; छोटा हिस्सा अभी पूरा चुकाया जाता है। हर बकाया आप ऑर्डर के पेज से चुकाते हैं।',
    depositDueBeforeDispatch:
      'हर बकाया विक्रेता के सामान भेजने से पहले, {days} दिनों के भीतर देय है।',
    depositDueOnDelivery: 'हर बकाया डिलीवरी के {days} दिनों के भीतर देय है।',
    blockedInstallation:
      'ऊपर का एक इंस्टॉलेशन इस पते पर बुक नहीं हो सकता। उसे हटाएँ, या कोई और पता चुनें। इसे अपने <link>कार्ट</link> में ठीक करें या कोई और पता चुनें।',
    blockedDelivery:
      'ऊपर की कोई चीज़ इस पते पर अभी जैसी है वैसे डिलीवर नहीं हो सकती। इसे अपने <link>कार्ट</link> में ठीक करें या कोई और पता चुनें।',
  },
  kn: {
    metaTitle: 'ಚೆಕ್‌ಔಟ್',
    stepCart: 'ಕಾರ್ಟ್',
    stepWhere: 'ಎಲ್ಲಿಗೆ ತಲುಪಿಸಬೇಕು',
    stepPay: 'ಪರಿಶೀಲಿಸಿ ಮತ್ತು ಪಾವತಿಸಿ',
    stepsLabel: 'ಚೆಕ್‌ಔಟ್ ಹಂತಗಳು',
    deliveryFreight: '{delivery} ಡೆಲಿವರಿ {amount}, GST ಸಹಿತ.',
    commitmentOrigin: '{city} {pincode} ಇಂದ ರವಾನೆಯಾಗುತ್ತದೆ.',
    commitmentTotals:
      'ಈ ಪೂರೈಕೆದಾರರ ಭಾಗ: ಸರಕು {goods}, ಅದರ ಮೇಲಿನ GST {gst}, GST ಸಹಿತ ಡೆಲಿವರಿ {freight}; ಒಟ್ಟು {total}.',
    noLongerOnSale: 'ಇನ್ನು ಮಾರಾಟದಲ್ಲಿಲ್ಲ',
    skuOrdered: 'SKU {sku} · {n} ಆರ್ಡರ್ ಮಾಡಲಾಗಿದೆ',
    collectTitle: 'ಬದಲಿಗೆ ಸ್ಟೋರ್‌ನಿಂದ ಪಡೆಯುತ್ತೀರಾ?',
    collectLegend: 'ಇವನ್ನು ನೀವೇ ಪಡೆಯಿರಿ, ಡೆಲಿವರಿ ಶುಲ್ಕವಿಲ್ಲದೆ',
    sellerGoods: '{seller} ಅವರ ಸರಕು, ಅವರ ಸ್ಟೋರ್‌ನಿಂದ',
    thisSellerGoods: 'ಈ ಮಾರಾಟಗಾರರ ಸರಕು, ಅವರ ಸ್ಟೋರ್‌ನಿಂದ',
    codeHint:
      'ಮಾರಾಟಗಾರರು ಅದನ್ನು ಸಿದ್ಧಪಡಿಸಿದಾಗ ನಾವು ನಿಮಗೆ ಒಂದು ಕೋಡ್ ಕಳುಹಿಸುತ್ತೇವೆ; ಪಡೆಯಲು ಅದನ್ನು ಅವರ ಕೌಂಟರ್‌ನಲ್ಲಿ ನೀಡಿ.',
    updateHow: 'ನಾನು ಇದನ್ನು ಹೇಗೆ ಪಡೆಯುತ್ತೇನೆ ಎಂಬುದನ್ನು ನವೀಕರಿಸಿ',
    cart: 'ಕಾರ್ಟ್',
    title: 'ಚೆಕ್‌ಔಟ್',
    waitingYou: 'ನಿಮಗಾಗಿ ಕಾಯಲಾಗುತ್ತಿದೆ',
    waitingTitle: '{amount} ರ ಒಂದು ಆರ್ಡರ್ ಪಾವತಿಗಾಗಿ ಕಾಯುತ್ತಿದೆ',
    waitingBody:
      'ಆರ್ಡರ್ ಮಾಡಲು ಇದನ್ನು ಪಾವತಿಸಿ. ನೀವು ಇದನ್ನು ಬಿಟ್ಟರೆ, ಇದು {when} ರೊಳಗೆ ರದ್ದಾಗುತ್ತದೆ, ಏನನ್ನೂ ತೆಗೆದುಕೊಳ್ಳುವುದಿಲ್ಲ, ಮತ್ತು ಇದರ ವಸ್ತುಗಳು ಹೊಸ ಚೆಕ್‌ಔಟ್‌ಗಾಗಿ ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿರುತ್ತವೆ.',
    pay: '{amount} ಪಾವತಿಸಿ',
    cartUnavailable: 'ನಿಮ್ಮ ಕಾರ್ಟ್ ಸ್ವಲ್ಪ ಹೊತ್ತು ಲಭ್ಯವಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಲು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    addressesUnavailable:
      'ನಿಮ್ಮ ಉಳಿಸಿದ ವಿಳಾಸಗಳು ಸ್ವಲ್ಪ ಹೊತ್ತು ಲಭ್ಯವಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಲು ರಿಫ್ರೆಶ್ ಮಾಡಿ, ಅಥವಾ ಕೆಳಗೆ ವಿಳಾಸ ನೀಡಿ.',
    whereTitle: 'ಇದನ್ನು ಎಲ್ಲಿಗೆ ತಲುಪಿಸಬೇಕು?',
    yourAddresses: 'ನಿಮ್ಮ ವಿಳಾಸಗಳು',
    newAddressBelow: 'ಹೊಸ ವಿಳಾಸ (ಕೆಳಗೆ)',
    orNewAddress: 'ಅಥವಾ ಹೊಸ ವಿಳಾಸ',
    theAddress: 'ವಿಳಾಸ',
    deliverHere: 'ಇಲ್ಲಿಗೆ ತಲುಪಿಸಿ',
    manageAddresses: 'ನಿಮ್ಮ ವಿಳಾಸಗಳನ್ನು ನಿರ್ವಹಿಸಿ',
    businessSites: 'ಅಥವಾ {business} ನ ಸೈಟ್‌ಗೆ ತಲುಪಿಸಿ',
    siteNote: 'ವ್ಯವಹಾರದ ಸೈಟ್: ವ್ಯವಹಾರವು ಈ ಸೈಟ್‌ಗಾಗಿ ಇಟ್ಟಿರುವ ವಿಳಾಸಕ್ಕೆ ಆರ್ಡರ್ ತಲುಪಿಸಲಾಗುತ್ತದೆ.',
    deliveringTo: 'ಇಲ್ಲಿಗೆ ತಲುಪಿಸಲಾಗುತ್ತಿದೆ',
    change: 'ಬದಲಾಯಿಸಿ',
    buyingFor:
      '<b>{name}</b> ಗಾಗಿ ಖರೀದಿಸುತ್ತಿದ್ದೀರಿ: ಮಾರಾಟಗಾರರ ತೆರಿಗೆ ಇನ್‌ವಾಯ್ಸ್‌ಗಳನ್ನು ಇದರ ಹೆಸರಿಗೆ ಮಾಡಲಾಗುತ್ತದೆ. <link>ಬದಲಾಯಿಸಿ</link>',
    buyingForGstin:
      '<b>{name}</b>, GSTIN {gstin} ಗಾಗಿ ಖರೀದಿಸುತ್ತಿದ್ದೀರಿ: ಮಾರಾಟಗಾರರ ತೆರಿಗೆ ಇನ್‌ವಾಯ್ಸ್‌ಗಳನ್ನು ಇದರ ಹೆಸರಿಗೆ ಮಾಡಲಾಗುತ್ತದೆ. <link>ಬದಲಾಯಿಸಿ</link>',
    chooseInCart: 'ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿ ಆರಿಸಿ',
    contactPayTitle: 'ಸಂಪರ್ಕ ಮತ್ತು ಪಾವತಿ',
    goodsBeforeGst: 'ಸರಕು, GST ಮೊದಲು',
    gstOnGoods: 'ಸರಕಿನ ಮೇಲಿನ GST',
    leviesOnGoods: 'ಸರಕಿನ ಮೇಲಿನ ಇತರ ಸುಂಕಗಳು',
    deliveryWithGst: 'ಡೆಲಿವರಿ, GST ಸಹಿತ',
    total: 'ಒಟ್ಟು',
    installationWithGst: 'ಅಳವಡಿಕೆ, GST ಸಹಿತ',
    installationFee: 'ಅಳವಡಿಕೆಯ ಮೇಲೆ {brand} ನ ಪ್ಲಾಟ್‌ಫಾರ್ಮ್ ಶುಲ್ಕ, GST ಸೇರಿ',
    youPay: 'ನೀವು ಪಾವತಿಸುವುದು',
    toPay: 'ಪಾವತಿಸಬೇಕಾದದ್ದು',
    discountNote:
      'ರಿಯಾಯಿತಿ {brand} ನದು: ಪ್ರತಿ ಮಾರಾಟಗಾರರ ತೆರಿಗೆ ಇನ್‌ವಾಯ್ಸ್‌ನಲ್ಲಿ ಪೂರ್ಣ ಬೆಲೆ ಕಾಣುತ್ತದೆ, ಮತ್ತು {brand} ಅವರಿಗೆ ವ್ಯತ್ಯಾಸವನ್ನು ಪಾವತಿಸುತ್ತದೆ.',
    couponNothing:
      'ನಿಮ್ಮ ಕೂಪನ್ {code} ಏನನ್ನೂ ಕಡಿಮೆ ಮಾಡುವುದಿಲ್ಲ: {reason} <link>ಅದನ್ನು ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿ ಬದಲಾಯಿಸಿ</link>',
    whoTakes: 'ಸರಕನ್ನು ಯಾರು ಪಡೆಯುತ್ತಾರೆ',
    theirMobile: 'ಅವರ ಮೊಬೈಲ್ ಸಂಖ್ಯೆ',
    floorLift: 'ಮಹಡಿ ಮತ್ತು ಲಿಫ್ಟ್ (ಐಚ್ಛಿಕ)',
    noteLabel: 'ಕೊರಿಯರ್ ಮತ್ತು ಮಾರಾಟಗಾರರಿಗೆ ಸೂಚನೆ (ಐಚ್ಛಿಕ)',
    notePlaceholder: 'ಗೇಟ್, ಹೆಗ್ಗುರುತು, ಸಮಯ',
    forClient: 'ಯಾವ ಕ್ಲೈಂಟ್‌ಗಾಗಿ (ಐಚ್ಛಿಕ)',
    forProject: 'ಯಾವ ಪ್ರಾಜೆಕ್ಟ್‌ಗಾಗಿ (ಐಚ್ಛಿಕ)',
    howYouPay: 'ನೀವು ಹೇಗೆ ಪಾವತಿಸುತ್ತೀರಿ',
    payNow:
      'ಈಗ {amount}: ಪಾವತಿ ಪುಟದಲ್ಲಿ ಕಾರ್ಡ್, UPI, ನೆಟ್ ಬ್ಯಾಂಕಿಂಗ್, ಬಡ್ಡಿಯೊಂದಿಗೆ EMI ಅಥವಾ ನಂತರ ಪಾವತಿ',
    noCostEmi: '{issuer} ಕಾರ್ಡ್‌ನಲ್ಲಿ ನೋ-ಕಾಸ್ಟ್ EMI: {plan}',
    tradeCredit:
      '{lender} ಅವರಿಂದ ಟ್ರೇಡ್ ಕ್ರೆಡಿಟ್ (ಬಳಸಲು {amount} ಉಳಿದಿದೆ): ಸಾಲದಾತರು ನಿಮ್ಮ ವ್ಯವಹಾರಕ್ಕಾಗಿ ಈ ಆರ್ಡರ್ ಪಾವತಿಸುತ್ತಾರೆ, ಮತ್ತು ನಿಮ್ಮ ವ್ಯವಹಾರ ಅವರ ಷರತ್ತುಗಳಂತೆ ಸಾಲದಾತರಿಗೆ ಮರುಪಾವತಿಸುತ್ತದೆ',
    creditShort:
      'ನಿಮ್ಮ ವ್ಯವಹಾರದ ಟ್ರೇಡ್ ಕ್ರೆಡಿಟ್‌ನಲ್ಲಿ ಬಳಸಲು {amount} ಉಳಿದಿದೆ, ಇದು ಈ ಆರ್ಡರ್‌ಗಿಂತ ಕಡಿಮೆ.',
    bankOffers: 'ಪಾವತಿ ಪುಟದಲ್ಲಿ ಬ್ಯಾಂಕ್ ಆಫರ್‌ಗಳು: {offers}.',
    holdHint:
      'ನೀವು ಒಮ್ಮೆ ಹೋಲ್ಡ್‌ಗೆ ಪಾವತಿಸುತ್ತೀರಿ. ಪ್ರತಿ ಮಾರಾಟಗಾರರಿಗೆ ಅವರ ಡೆಲಿವರಿಯ 7 ದಿನಗಳ ನಂತರ ಪಾವತಿಸಲಾಗುತ್ತದೆ; ಅಲ್ಲಿಯವರೆಗೆ ತಪ್ಪಾದದ್ದನ್ನು ಫೋಟೋಗಳೊಂದಿಗೆ ಹಿಂದಿರುಗಿಸಬಹುದು.',
    placeAndPay: 'ಆರ್ಡರ್ ಮಾಡಿ ಮತ್ತು ಪಾವತಿಸಿ',
    depositChoice: 'ಈಗ {percent}% ಮುಂಗಡ ಪಾವತಿಸಿ, ಉಳಿದದ್ದು ನಂತರ',
    depositHint:
      '{min} ಅಥವಾ ಅದಕ್ಕಿಂತ ಹೆಚ್ಚಿನ ಪ್ರತಿ ಮಾರಾಟಗಾರರ ಭಾಗದ ಮೇಲೆ; ಚಿಕ್ಕ ಭಾಗವನ್ನು ಈಗಲೇ ಪೂರ್ತಿ ಪಾವತಿಸಲಾಗುತ್ತದೆ. ಪ್ರತಿ ಬಾಕಿಯನ್ನು ನೀವು ಆರ್ಡರ್ ಪುಟದಿಂದ ಪಾವತಿಸುತ್ತೀರಿ.',
    depositDueBeforeDispatch:
      'ಪ್ರತಿ ಬಾಕಿಯನ್ನು ಮಾರಾಟಗಾರರು ಸರಕು ಕಳುಹಿಸುವ ಮೊದಲು, {days} ದಿನಗಳೊಳಗೆ ಪಾವತಿಸಬೇಕು.',
    depositDueOnDelivery: 'ಪ್ರತಿ ಬಾಕಿಯನ್ನು ವಿತರಣೆಯ {days} ದಿನಗಳೊಳಗೆ ಪಾವತಿಸಬೇಕು.',
    blockedInstallation:
      'ಮೇಲಿನ ಒಂದು ಅಳವಡಿಕೆಯನ್ನು ಈ ವಿಳಾಸಕ್ಕೆ ಬುಕ್ ಮಾಡಲು ಆಗುವುದಿಲ್ಲ. ಅದನ್ನು ತೆಗೆದುಹಾಕಿ, ಅಥವಾ ಬೇರೆ ವಿಳಾಸ ಆರಿಸಿ. ಇದನ್ನು ನಿಮ್ಮ <link>ಕಾರ್ಟ್‌ನಲ್ಲಿ</link> ಸರಿಪಡಿಸಿ ಅಥವಾ ಬೇರೆ ವಿಳಾಸ ಆರಿಸಿ.',
    blockedDelivery:
      'ಮೇಲಿನ ಏನೋ ಒಂದನ್ನು ಈಗಿರುವಂತೆ ಈ ವಿಳಾಸಕ್ಕೆ ತಲುಪಿಸಲು ಆಗುವುದಿಲ್ಲ. ಇದನ್ನು ನಿಮ್ಮ <link>ಕಾರ್ಟ್‌ನಲ್ಲಿ</link> ಸರಿಪಡಿಸಿ ಅಥವಾ ಬೇರೆ ವಿಳಾಸ ಆರಿಸಿ.',
  },
});
