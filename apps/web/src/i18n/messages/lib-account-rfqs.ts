// A buyer's RFQs in words (lib/account/rfqs.ts): states, counts, bids, lines and errors.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountRfqs = defineCatalogue('libAccountRfqs', {
  en: {
    'status.open': 'Taking bids',
    'status.ordering': 'Waiting for your payment',
    'status.ordered': 'Ordered',
    'status.cancelled': 'Cancelled',
    'status.expired': 'Closed without an order',
    counts:
      '{items, plural, one {# item} other {# items}} · {bids, plural, one {# bid} other {# bids}}',
    tagWithdrawn: 'Withdrawn',
    tagChosen: 'Chosen',
    tagNotChosen: 'Not chosen',
    tagExpired: 'Expired',
    line: '{quantity} {unit} of {description}',
    lineUnits: '{quantity} units of {description}',
    'error.rfq_row':
      'Each item needs a SKU, or a description and its category, and a quantity from 1 to {max}.',
    'error.rfq_lines': 'Add at least one item you want a price for.',
    'error.rfq_wanted_by': 'Choose the date you want it by, from tomorrow on.',
    'error.rfq_note': 'Keep the note under 1,000 characters.',
    'error.rfq_choice': 'Choose a bid for at least one item.',
    'error.RFQ_INVALID':
      'Something in the request is not right: each item needs a SKU, or a description and its category, and the date must be after today.',
    'error.SKU_UNKNOWN':
      'We do not know one of those SKUs. Check it on the product’s page, or describe the item and choose its category instead.',
    'error.BID_EXPIRED':
      'A bid you chose has expired since you looked. Nothing was taken; choose another bid for that item.',
    'error.BID_WITHDRAWN':
      'A seller withdrew a bid you chose. Nothing was taken; choose another bid for that item.',
    'error.BID_NOT_OPEN': 'A bid you chose can no longer be accepted; choose another.',
    'error.RFQ_NOT_OPEN':
      'This request no longer takes orders: it is already being ordered, or it was cancelled or closed.',
    'error.PRICE_CHANGED':
      'A seller changed their bid while you were choosing. Nothing was taken; check the prices below and order again.',
    'error.CHOICE_INVALID': 'Choose one bid for each item you order, and at least one item.',
    'error.CART_INVALID':
      'An item you chose cannot be bought from that seller as it is now; choose another bid for it.',
    'error.OUT_OF_STOCK': 'A seller has run out of an item you chose; choose another bid for it.',
    'stock.in_stock': 'In stock as last counted',
    'stock.short': 'Fewer in stock than asked, as last counted',
    'stock.untracked': 'Stock not counted online',
    stockWithFreshness: '{stock} ({freshness})',
    'freshness.confirmed': 'counted recently',
    'freshness.stale': 'an old count; the seller confirms it when accepting',
    'freshness.unconfirmed': 'not counted yet',
    'freshness.untracked': 'not counted online',
    'rowReason.left_out': 'you left it out',
    'rowReason.unmatched': 'it is not matched to a product yet',
    'rowReason.unconfirmed': 'the AI matched it; confirm the match first',
    'rowReason.needs_review': 'it waits for your review',
    'rowReason.unreviewed_draft': 'it was read from a PDF; check and save it first',
    'rowReason.unit_unclear': 'its unit did not convert; give the quantity to buy',
    'rowReason.ordered': 'it is ordered already',
    'rowReason.in_cart': 'it is in a cart',
    'rowReason.in_rfq': 'another request for bids asks for it',
    'rowReason.above_maximum': 'its quantity is more than one order takes',
    'rowReason.not_asked': 'this request does not ask for it',
    'problem.offer_withdrawn': 'the seller took the offer off sale',
    'problem.location_closed': 'the seller’s warehouse is closed',
    'problem.seller_ineligible': 'the seller cannot sell now',
    'problem.variant_unavailable': 'the product is no longer on sale',
    'problem.below_minimum': 'below the seller’s minimum',
    'problem.above_maximum': 'above the seller’s maximum',
    'problem.out_of_stock': 'the seller has too few in stock',
    'problem.tax_rate_missing': 'its tax rate is not set; ask us',
    'problem.pickup_contact_missing': 'the seller’s warehouse has no pickup contact',
    'problem.not_serviceable': 'it is not delivered to your site',
    'problem.sample_unavailable': 'no sample is available',
    'problem.brand_restricted': 'the brand sells it only through its authorised dealers',
    'error.BID_CHANGED':
      'A seller changed a bid you chose since you compared it. Nothing was taken; look at the bids again.',
    'error.FORBIDDEN':
      'Only an owner of the business may order its requests for bids. Ask an owner to order it.',
  },
  hi: {
    'status.open': 'बोलियाँ ली जा रही हैं',
    'status.ordering': 'आपके भुगतान की प्रतीक्षा',
    'status.ordered': 'ऑर्डर हो गया',
    'status.cancelled': 'रद्द किया गया',
    'status.expired': 'बिना ऑर्डर के बंद',
    counts:
      '{items, plural, one {# आइटम} other {# आइटम}} · {bids, plural, one {# बोली} other {# बोलियाँ}}',
    tagWithdrawn: 'वापस ली गई',
    tagChosen: 'चुनी गई',
    tagNotChosen: 'नहीं चुनी गई',
    tagExpired: 'समय खत्म',
    line: '{quantity} {unit} {description}',
    lineUnits: '{quantity} यूनिट {description}',
    'error.rfq_row':
      'हर आइटम के लिए SKU, या विवरण और उसकी श्रेणी, और 1 से {max} तक की मात्रा चाहिए।',
    'error.rfq_lines': 'कम से कम एक ऐसा आइटम जोड़ें जिसकी आपको कीमत चाहिए।',
    'error.rfq_wanted_by': 'वह तारीख चुनें जब तक आपको यह चाहिए, कल या उसके बाद की।',
    'error.rfq_note': 'नोट 1,000 अक्षरों से कम रखें।',
    'error.rfq_choice': 'कम से कम एक आइटम के लिए बोली चुनें।',
    'error.RFQ_INVALID':
      'अनुरोध में कुछ सही नहीं है: हर आइटम के लिए SKU, या विवरण और उसकी श्रेणी चाहिए, और तारीख आज के बाद की होनी चाहिए।',
    'error.SKU_UNKNOWN':
      'इनमें से एक SKU हम नहीं पहचानते। इसे उत्पाद के पेज पर जाँचें, या इसके बजाय आइटम का विवरण लिखें और उसकी श्रेणी चुनें।',
    'error.BID_EXPIRED':
      'आपकी चुनी हुई एक बोली आपके देखने के बाद खत्म हो गई। कुछ नहीं लिया गया; उस आइटम के लिए कोई दूसरी बोली चुनें।',
    'error.BID_WITHDRAWN':
      'एक विक्रेता ने आपकी चुनी हुई बोली वापस ले ली। कुछ नहीं लिया गया; उस आइटम के लिए कोई दूसरी बोली चुनें।',
    'error.BID_NOT_OPEN': 'आपकी चुनी हुई एक बोली अब स्वीकार नहीं की जा सकती; कोई दूसरी चुनें।',
    'error.RFQ_NOT_OPEN':
      'यह अनुरोध अब ऑर्डर नहीं लेता: इसका ऑर्डर पहले से हो रहा है, या यह रद्द या बंद हो गया।',
    'error.PRICE_CHANGED':
      'आपके चुनते समय एक विक्रेता ने अपनी बोली बदल दी। कुछ नहीं लिया गया; नीचे कीमतें जाँचें और फिर से ऑर्डर करें।',
    'error.CHOICE_INVALID':
      'आप जो भी आइटम ऑर्डर करें, हर एक के लिए एक बोली चुनें, और कम से कम एक आइटम।',
    'error.CART_INVALID':
      'आपका चुना हुआ एक आइटम अभी उस विक्रेता से नहीं खरीदा जा सकता; उसके लिए कोई दूसरी बोली चुनें।',
    'error.OUT_OF_STOCK':
      'आपके चुने हुए एक आइटम का स्टॉक विक्रेता के पास खत्म हो गया है; उसके लिए कोई दूसरी बोली चुनें।',
    'stock.in_stock': 'पिछली गिनती में स्टॉक में',
    'stock.short': 'पिछली गिनती में माँगे से कम स्टॉक',
    'stock.untracked': 'स्टॉक ऑनलाइन नहीं गिना जाता',
    stockWithFreshness: '{stock} ({freshness})',
    'freshness.confirmed': 'हाल में गिना गया',
    'freshness.stale': 'पुरानी गिनती; विक्रेता स्वीकार करते समय पुष्टि करता है',
    'freshness.unconfirmed': 'अभी गिना नहीं गया',
    'freshness.untracked': 'ऑनलाइन नहीं गिना जाता',
    'rowReason.left_out': 'आपने इसे छोड़ दिया',
    'rowReason.unmatched': 'यह अभी किसी उत्पाद से नहीं मिली',
    'rowReason.unconfirmed': 'इसे AI ने मिलाया है; पहले मेल की पुष्टि करें',
    'rowReason.needs_review': 'यह आपकी जाँच का इंतज़ार कर रही है',
    'rowReason.unreviewed_draft': 'यह PDF से पढ़ी गई है; पहले जाँचकर सहेजें',
    'rowReason.unit_unclear': 'इसकी इकाई नहीं बदली जा सकी; खरीदने की मात्रा डालें',
    'rowReason.ordered': 'यह पहले ही ऑर्डर हो चुकी है',
    'rowReason.in_cart': 'यह किसी कार्ट में है',
    'rowReason.in_rfq': 'बोलियों का दूसरा अनुरोध इसे माँगता है',
    'rowReason.above_maximum': 'इसकी मात्रा एक ऑर्डर की सीमा से अधिक है',
    'rowReason.not_asked': 'यह अनुरोध इसे नहीं माँगता',
    'problem.offer_withdrawn': 'विक्रेता ने ऑफ़र बिक्री से हटा लिया',
    'problem.location_closed': 'विक्रेता का गोदाम बंद है',
    'problem.seller_ineligible': 'विक्रेता अभी नहीं बेच सकता',
    'problem.variant_unavailable': 'उत्पाद अब बिक्री पर नहीं है',
    'problem.below_minimum': 'विक्रेता की न्यूनतम मात्रा से कम',
    'problem.above_maximum': 'विक्रेता की अधिकतम मात्रा से अधिक',
    'problem.out_of_stock': 'विक्रेता के पास स्टॉक कम है',
    'problem.tax_rate_missing': 'इसकी कर दर तय नहीं है; हमसे पूछें',
    'problem.pickup_contact_missing': 'विक्रेता के गोदाम का पिकअप संपर्क नहीं है',
    'problem.not_serviceable': 'यह आपकी साइट तक नहीं पहुँचाया जाता',
    'problem.sample_unavailable': 'नमूना उपलब्ध नहीं है',
    'problem.brand_restricted': 'ब्रांड इसे केवल अपने अधिकृत डीलरों से बेचता है',
    'error.BID_CHANGED':
      'आपके तुलना करने के बाद किसी विक्रेता ने चुनी गई बोली बदल दी। कुछ नहीं लिया गया; बोलियाँ फिर से देखें।',
    'error.FORBIDDEN':
      'व्यवसाय के बोली अनुरोध केवल उसका मालिक ऑर्डर कर सकता है। किसी मालिक से ऑर्डर करने को कहें।',
  },
  kn: {
    'status.open': 'ಬಿಡ್‌ಗಳನ್ನು ಸ್ವೀಕರಿಸಲಾಗುತ್ತಿದೆ',
    'status.ordering': 'ನಿಮ್ಮ ಪಾವತಿಗಾಗಿ ಕಾಯಲಾಗುತ್ತಿದೆ',
    'status.ordered': 'ಆರ್ಡರ್ ಮಾಡಲಾಗಿದೆ',
    'status.cancelled': 'ರದ್ದುಗೊಂಡಿದೆ',
    'status.expired': 'ಆರ್ಡರ್ ಇಲ್ಲದೆ ಮುಚ್ಚಲಾಗಿದೆ',
    counts:
      '{items, plural, one {# ವಸ್ತು} other {# ವಸ್ತುಗಳು}} · {bids, plural, one {# ಬಿಡ್} other {# ಬಿಡ್‌ಗಳು}}',
    tagWithdrawn: 'ಹಿಂಪಡೆಯಲಾಗಿದೆ',
    tagChosen: 'ಆಯ್ಕೆಯಾಗಿದೆ',
    tagNotChosen: 'ಆಯ್ಕೆಯಾಗಿಲ್ಲ',
    tagExpired: 'ಅವಧಿ ಮುಗಿದಿದೆ',
    line: '{quantity} {unit} {description}',
    lineUnits: '{quantity} ಯೂನಿಟ್ {description}',
    'error.rfq_row':
      'ಪ್ರತಿ ವಸ್ತುವಿಗೆ SKU, ಅಥವಾ ವಿವರಣೆ ಮತ್ತು ಅದರ ವರ್ಗ, ಮತ್ತು 1 ರಿಂದ {max} ರ ವರೆಗಿನ ಪ್ರಮಾಣ ಬೇಕು.',
    'error.rfq_lines': 'ನಿಮಗೆ ಬೆಲೆ ಬೇಕಾದ ಕನಿಷ್ಠ ಒಂದು ವಸ್ತುವನ್ನು ಸೇರಿಸಿ.',
    'error.rfq_wanted_by': 'ನಿಮಗೆ ಇದು ಯಾವ ದಿನಾಂಕದೊಳಗೆ ಬೇಕು ಎಂದು ಆರಿಸಿ, ನಾಳೆಯಿಂದ ಮುಂದೆ.',
    'error.rfq_note': 'ಟಿಪ್ಪಣಿಯನ್ನು 1,000 ಅಕ್ಷರಗಳಿಗಿಂತ ಕಡಿಮೆ ಇಡಿ.',
    'error.rfq_choice': 'ಕನಿಷ್ಠ ಒಂದು ವಸ್ತುವಿಗೆ ಬಿಡ್ ಆರಿಸಿ.',
    'error.RFQ_INVALID':
      'ವಿನಂತಿಯಲ್ಲಿ ಏನೋ ಸರಿಯಿಲ್ಲ: ಪ್ರತಿ ವಸ್ತುವಿಗೆ SKU, ಅಥವಾ ವಿವರಣೆ ಮತ್ತು ಅದರ ವರ್ಗ ಬೇಕು, ಮತ್ತು ದಿನಾಂಕ ಇಂದಿನ ನಂತರದ್ದಾಗಿರಬೇಕು.',
    'error.SKU_UNKNOWN':
      'ಆ SKU ಗಳಲ್ಲಿ ಒಂದು ನಮಗೆ ಗೊತ್ತಿಲ್ಲ. ಉತ್ಪನ್ನದ ಪುಟದಲ್ಲಿ ಅದನ್ನು ಪರಿಶೀಲಿಸಿ, ಅಥವಾ ಬದಲಿಗೆ ವಸ್ತುವನ್ನು ವಿವರಿಸಿ ಅದರ ವರ್ಗವನ್ನು ಆರಿಸಿ.',
    'error.BID_EXPIRED':
      'ನೀವು ನೋಡಿದ ನಂತರ ನೀವು ಆರಿಸಿದ ಒಂದು ಬಿಡ್‌ನ ಅವಧಿ ಮುಗಿದಿದೆ. ಏನನ್ನೂ ತೆಗೆದುಕೊಂಡಿಲ್ಲ; ಆ ವಸ್ತುವಿಗೆ ಬೇರೆ ಬಿಡ್ ಆರಿಸಿ.',
    'error.BID_WITHDRAWN':
      'ನೀವು ಆರಿಸಿದ ಬಿಡ್ ಅನ್ನು ಒಬ್ಬ ಮಾರಾಟಗಾರರು ಹಿಂಪಡೆದಿದ್ದಾರೆ. ಏನನ್ನೂ ತೆಗೆದುಕೊಂಡಿಲ್ಲ; ಆ ವಸ್ತುವಿಗೆ ಬೇರೆ ಬಿಡ್ ಆರಿಸಿ.',
    'error.BID_NOT_OPEN':
      'ನೀವು ಆರಿಸಿದ ಒಂದು ಬಿಡ್ ಅನ್ನು ಇನ್ನು ಒಪ್ಪಿಕೊಳ್ಳಲು ಆಗುವುದಿಲ್ಲ; ಬೇರೊಂದನ್ನು ಆರಿಸಿ.',
    'error.RFQ_NOT_OPEN':
      'ಈ ವಿನಂತಿ ಇನ್ನು ಆರ್ಡರ್‌ಗಳನ್ನು ತೆಗೆದುಕೊಳ್ಳುವುದಿಲ್ಲ: ಇದನ್ನು ಈಗಾಗಲೇ ಆರ್ಡರ್ ಮಾಡಲಾಗುತ್ತಿದೆ, ಅಥವಾ ಇದು ರದ್ದಾಗಿದೆ ಅಥವಾ ಮುಚ್ಚಲಾಗಿದೆ.',
    'error.PRICE_CHANGED':
      'ನೀವು ಆರಿಸುತ್ತಿರುವಾಗ ಒಬ್ಬ ಮಾರಾಟಗಾರರು ತಮ್ಮ ಬಿಡ್ ಬದಲಾಯಿಸಿದ್ದಾರೆ. ಏನನ್ನೂ ತೆಗೆದುಕೊಂಡಿಲ್ಲ; ಕೆಳಗಿನ ಬೆಲೆಗಳನ್ನು ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಆರ್ಡರ್ ಮಾಡಿ.',
    'error.CHOICE_INVALID':
      'ನೀವು ಆರ್ಡರ್ ಮಾಡುವ ಪ್ರತಿ ವಸ್ತುವಿಗೆ ಒಂದು ಬಿಡ್ ಆರಿಸಿ, ಮತ್ತು ಕನಿಷ್ಠ ಒಂದು ವಸ್ತು.',
    'error.CART_INVALID':
      'ನೀವು ಆರಿಸಿದ ಒಂದು ವಸ್ತುವನ್ನು ಈಗ ಆ ಮಾರಾಟಗಾರರಿಂದ ಖರೀದಿಸಲು ಆಗುವುದಿಲ್ಲ; ಅದಕ್ಕೆ ಬೇರೆ ಬಿಡ್ ಆರಿಸಿ.',
    'error.OUT_OF_STOCK':
      'ನೀವು ಆರಿಸಿದ ಒಂದು ವಸ್ತು ಮಾರಾಟಗಾರರ ಬಳಿ ಖಾಲಿಯಾಗಿದೆ; ಅದಕ್ಕೆ ಬೇರೆ ಬಿಡ್ ಆರಿಸಿ.',
    'stock.in_stock': 'ಕೊನೆಯ ಎಣಿಕೆಯಲ್ಲಿ ಸ್ಟಾಕ್‌ನಲ್ಲಿದೆ',
    'stock.short': 'ಕೊನೆಯ ಎಣಿಕೆಯಲ್ಲಿ ಕೇಳಿದ್ದಕ್ಕಿಂತ ಕಡಿಮೆ ಸ್ಟಾಕ್',
    'stock.untracked': 'ಸ್ಟಾಕ್ ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಎಣಿಸಲಾಗುವುದಿಲ್ಲ',
    stockWithFreshness: '{stock} ({freshness})',
    'freshness.confirmed': 'ಇತ್ತೀಚೆಗೆ ಎಣಿಸಲಾಗಿದೆ',
    'freshness.stale': 'ಹಳೆಯ ಎಣಿಕೆ; ಸ್ವೀಕರಿಸುವಾಗ ಮಾರಾಟಗಾರರು ಖಚಿತಪಡಿಸುತ್ತಾರೆ',
    'freshness.unconfirmed': 'ಇನ್ನೂ ಎಣಿಸಿಲ್ಲ',
    'freshness.untracked': 'ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಎಣಿಸಲಾಗುವುದಿಲ್ಲ',
    'rowReason.left_out': 'ನೀವು ಇದನ್ನು ಬಿಟ್ಟಿದ್ದೀರಿ',
    'rowReason.unmatched': 'ಇದು ಇನ್ನೂ ಯಾವುದೇ ಉತ್ಪನ್ನಕ್ಕೆ ಹೊಂದಿಲ್ಲ',
    'rowReason.unconfirmed': 'ಇದನ್ನು AI ಹೊಂದಿಸಿದೆ; ಮೊದಲು ಹೊಂದಾಣಿಕೆಯನ್ನು ಖಚಿತಪಡಿಸಿ',
    'rowReason.needs_review': 'ಇದು ನಿಮ್ಮ ಪರಿಶೀಲನೆಗೆ ಕಾಯುತ್ತಿದೆ',
    'rowReason.unreviewed_draft': 'ಇದನ್ನು PDF ನಿಂದ ಓದಲಾಗಿದೆ; ಮೊದಲು ಪರಿಶೀಲಿಸಿ ಉಳಿಸಿ',
    'rowReason.unit_unclear': 'ಇದರ ಘಟಕ ಬದಲಾಗಲಿಲ್ಲ; ಖರೀದಿಸುವ ಪ್ರಮಾಣ ನೀಡಿ',
    'rowReason.ordered': 'ಇದನ್ನು ಈಗಾಗಲೇ ಆರ್ಡರ್ ಮಾಡಲಾಗಿದೆ',
    'rowReason.in_cart': 'ಇದು ಒಂದು ಕಾರ್ಟ್‌ನಲ್ಲಿದೆ',
    'rowReason.in_rfq': 'ಬಿಡ್‌ಗಳ ಇನ್ನೊಂದು ವಿನಂತಿ ಇದನ್ನು ಕೇಳುತ್ತದೆ',
    'rowReason.above_maximum': 'ಇದರ ಪ್ರಮಾಣ ಒಂದು ಆರ್ಡರ್ ತೆಗೆದುಕೊಳ್ಳುವುದಕ್ಕಿಂತ ಹೆಚ್ಚು',
    'rowReason.not_asked': 'ಈ ವಿನಂತಿ ಇದನ್ನು ಕೇಳುವುದಿಲ್ಲ',
    'problem.offer_withdrawn': 'ಮಾರಾಟಗಾರರು ಆಫರ್ ಅನ್ನು ಮಾರಾಟದಿಂದ ತೆಗೆದಿದ್ದಾರೆ',
    'problem.location_closed': 'ಮಾರಾಟಗಾರರ ಗೋದಾಮು ಮುಚ್ಚಿದೆ',
    'problem.seller_ineligible': 'ಮಾರಾಟಗಾರರು ಈಗ ಮಾರಲಾಗದು',
    'problem.variant_unavailable': 'ಉತ್ಪನ್ನ ಇನ್ನು ಮಾರಾಟದಲ್ಲಿಲ್ಲ',
    'problem.below_minimum': 'ಮಾರಾಟಗಾರರ ಕನಿಷ್ಠಕ್ಕಿಂತ ಕಡಿಮೆ',
    'problem.above_maximum': 'ಮಾರಾಟಗಾರರ ಗರಿಷ್ಠಕ್ಕಿಂತ ಹೆಚ್ಚು',
    'problem.out_of_stock': 'ಮಾರಾಟಗಾರರ ಬಳಿ ಸ್ಟಾಕ್ ಕಡಿಮೆ ಇದೆ',
    'problem.tax_rate_missing': 'ಇದರ ತೆರಿಗೆ ದರ ನಿಗದಿಯಾಗಿಲ್ಲ; ನಮ್ಮನ್ನು ಕೇಳಿ',
    'problem.pickup_contact_missing': 'ಮಾರಾಟಗಾರರ ಗೋದಾಮಿಗೆ ಪಿಕಪ್ ಸಂಪರ್ಕವಿಲ್ಲ',
    'problem.not_serviceable': 'ಇದನ್ನು ನಿಮ್ಮ ಸೈಟ್‌ಗೆ ತಲುಪಿಸಲಾಗುವುದಿಲ್ಲ',
    'problem.sample_unavailable': 'ಮಾದರಿ ಲಭ್ಯವಿಲ್ಲ',
    'problem.brand_restricted': 'ಬ್ರ್ಯಾಂಡ್ ಇದನ್ನು ತನ್ನ ಅಧಿಕೃತ ಡೀಲರ್‌ಗಳ ಮೂಲಕ ಮಾತ್ರ ಮಾರುತ್ತದೆ',
    'error.BID_CHANGED':
      'ನೀವು ಹೋಲಿಸಿದ ನಂತರ ಮಾರಾಟಗಾರರು ನೀವು ಆರಿಸಿದ ಬಿಡ್ ಬದಲಾಯಿಸಿದ್ದಾರೆ. ಏನನ್ನೂ ತೆಗೆದುಕೊಂಡಿಲ್ಲ; ಬಿಡ್‌ಗಳನ್ನು ಮತ್ತೆ ನೋಡಿ.',
    'error.FORBIDDEN':
      'ವ್ಯವಹಾರದ ಬಿಡ್ ವಿನಂತಿಗಳನ್ನು ಅದರ ಮಾಲೀಕರು ಮಾತ್ರ ಆರ್ಡರ್ ಮಾಡಬಹುದು. ಆರ್ಡರ್ ಮಾಡಲು ಮಾಲೀಕರನ್ನು ಕೇಳಿ.',
  },
});
