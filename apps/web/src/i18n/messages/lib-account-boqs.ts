// A buyer's BOQs in words (lib/account/boqs.ts): states, sources, matches, rows, refusals, errors.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountBoqs = defineCatalogue('libAccountBoqs', {
  en: {
    'status.review': 'To review',
    'status.carted': 'In your cart',
    'status.discarded': 'Deleted',
    'source.upload': 'Uploaded',
    'source.template': 'From a template',
    'source.board': 'From a board',
    counts: '{rows, plural, one {# row} other {# rows}} · {matched} matched',
    matchAi: 'Matched by AI — check it',
    'match.matched': 'Matched',
    'match.ambiguous': 'Choose one',
    'match.unmatched': 'No match',
    'match.left_out': 'Left out',
    row: '{given} of {item}',
    rowSized: '{given} of {item}, {size}',
    convPacks: '{given} is {n, plural, one {# pack} other {# packs}}',
    convAsGiven: 'As given: {n}',
    convUnclear: 'Unit unclear: {given} is taken as {n}. Check the quantity',
    noRoom: 'No room given',
    'skip.variant_unavailable': 'it is no longer on sale. Choose another product for it',
    'skip.CART_FULL': 'your cart is full. Check out or remove some, then add again',
    'skip.NOT_OFFERED': 'no seller offers it where you are now',
    'skip.QUANTITY_INVALID': 'the quantity must be from 1 to {max}',
    'skip.CITY_REQUIRED': 'choose your city in the shop first',
    'skip.unit_unclear':
      'we could not work out how many to buy from its unit. Enter the quantity to buy',
    'skip.unconfirmed': 'the AI matched it. Check the product and confirm the match first',
    'skip.in_other_cart': 'another member of the business has it in their cart',
    skipOther: 'the cart could not take it',
    'error.boq_name': 'Give the BOQ a name, up to {max} characters.',
    'error.boq_rows': 'Add between 1 and {max} rows, each with an item and a quantity above zero.',
    'error.boq_choice': 'Choose a product for the row, or leave it out.',
    'error.boq_quantity': 'Give the quantity to buy as a whole number from 1 to {max}.',
    'error.BOQ_INVALID':
      'Something in the BOQ is not right: each row needs an item and a quantity above zero, and a template or board must still exist.',
    'error.NOT_FOUND': 'We could not find that; it may have been deleted. Refresh and try again.',
    'error.VARIANT_UNAVAILABLE': 'That product is not on sale now; choose another for the row.',
    'error.ROW_NOT_MATCHED': 'Choose a product for this row first, then change its quantity.',
    'error.SPEC_APPROVED':
      'This product’s specification was approved; ask for the substitute to be approved first.',
    'error.NOTHING_TO_ASSIST':
      'Every row is matched or left out already; there is nothing to ask the AI.',
    'error.NOTHING_TO_CART':
      'Match at least one row to a product first; rows already ordered are not added again.',
    'error.BOQ_LIMIT': 'You have 50 BOQs. Delete one you no longer need, then add this one.',
    'error.assist_disabled':
      'The AI assist is switched off just now. Choose a product for each row yourself.',
    'error.assist_quota':
      'The AI assist has been used a lot today; try again tomorrow, or choose yourself.',
    'error.assist_refused':
      'The AI’s answer could not be used, so nothing changed. Choose a product for each row yourself.',
    'error.assist_failed':
      'The AI assist is not available just now; nothing changed. Try again later.',
    workBoxes: '{given} with {wastage}% wastage is {exact} boxes of {per} each, so {n} to buy',
    workRolls: '{given} with {wastage}% wastage is {exact} rolls of {per} each, so {n} to buy',
    workPacks: '{given} is {exact} packs of {per} each, so {n} to buy',
    fromPage: 'PDF page {page}',
    fromSheetLine: 'sheet “{sheet}”, row {line}',
    fromLine: 'row {line} of the file',
    'review.ambiguous_decimal':
      'The quantity reads two ways (like 1,200 or 1.200). Say which you meant in the correction below.',
    'review.heading':
      'No quantity: a heading, or a line to finish. Give its quantity below, or leave the row out.',
    'review.duplicate':
      'The same line as an earlier row in this room. Leave one out if it was entered twice.',
    'review.pdf_draft':
      'A draft the AI read from the PDF. Check it against the file, then accept it as read, correct it below or leave it out.',
    corrected: '{field}: {before} → {after}',
    'field.item': 'item',
    'field.size': 'size',
    'field.quantity': 'quantity',
    'field.unit': 'unit',
    'field.room': 'room',
    blank: '(blank)',
    'progress.in_cart': 'In your cart',
    'progress.ordered': 'Ordered',
    'skip.needs_review': 'it waits for your review. Correct it below, or leave it out',
    'skip.unreviewed_draft': 'it was read from a PDF. Check it and save it first',
    'error.boq_correction':
      'Give the row an item and a quantity above zero, with a dot, not a comma, for decimals (1200.5); each value within its length.',
    'error.BOQ_BATCH_GAP':
      'Some rows were not sent in order. Choose the file again on the BOQ’s page to finish.',
    'error.BOQ_COMPLETE': 'This BOQ is complete; it takes no more rows.',
    'error.NOTHING_TO_CORRECT': 'Nothing in the row changed.',
    'error.BOQ_CHANGED':
      'The BOQ changed while you were correcting it. Look at the row again and retry.',
    'error.BOQ_CORRECTIONS_LIMIT':
      'This BOQ has had as many corrections as it keeps. Make a new BOQ from the file.',
    'error.BOQ_SOURCE_INVALID':
      'The file could not be kept with the BOQ. Upload it again, or untick keeping a copy.',
    convWorked: '{given} is {n} to buy',
    'error.BOQ_BATCH_CONFLICT':
      'Those rows were sent before from another file. Choose the file this BOQ was uploaded from.',
    'error.BOQ_SOURCE_TAKEN':
      'That file is kept with another BOQ already. Upload it again for this one.',
    // B9 (TD-02): a PDF read by the AI.
    acceptedAsRead: 'accepted as read',
    'pdf.disabled': 'Reading PDFs is switched off just now. Type or paste the rows instead.',
    'pdf.quota':
      'PDFs have been read a lot today. Try again tomorrow, or type or paste the rows instead.',
    'pdf.refused': 'The AI would not read this PDF. Type or paste the rows instead.',
    'pdf.invalid_output':
      'The AI’s reading of this PDF could not be used, so no BOQ was made. Try again, or type or paste the rows instead.',
    'pdf.failed':
      'The PDF could not be read just now, so no BOQ was made. Try again later, or type or paste the rows instead.',
    'pdf.upload': 'The PDF could not be uploaded. Check it is under 10 MB and try again.',
    'error.BOQ_PDF_EMPTY':
      'No BOQ rows could be read from the PDF, so no BOQ was made. Type or paste the rows instead.',
    'error.site_name': 'Name the site in 1 to 80 characters.',
    'error.CONTEXT_NAME_TAKEN': 'The business already has an open site by that name.',
    'error.CONTEXT_INVALID': 'Choose an open site of the business.',
    'error.CONTEXT_LIMIT':
      'The business has 200 open sites. Close one that is finished, then add this one.',
    'error.FORBIDDEN': 'Your role in this business cannot do that. Ask its owner.',
    'progress.in_rfq': 'Asked for in a request for bids',
    'skip.in_rfq': 'a request for bids asks for it; order it from there',
    'error.NOTHING_TO_ASK':
      'No row can be asked for now: each is unmatched, waits for review, or is in a cart, a request or an order.',
    'error.rfq_wanted_by': 'Choose the date you want it by, from tomorrow on.',
    'error.rfq_note': 'Keep the note under 1,000 characters.',
  },
  hi: {
    'status.review': 'जाँचना है',
    'status.carted': 'आपके कार्ट में',
    'status.discarded': 'हटा दिया गया',
    'source.upload': 'अपलोड किया गया',
    'source.template': 'टेम्पलेट से',
    'source.board': 'बोर्ड से',
    counts: '{rows, plural, one {# पंक्ति} other {# पंक्तियाँ}} · {matched} मिलीं',
    matchAi: 'AI ने मिलाया — इसे जाँचें',
    'match.matched': 'मिल गया',
    'match.ambiguous': 'एक चुनें',
    'match.unmatched': 'कोई मेल नहीं',
    'match.left_out': 'छोड़ दिया गया',
    row: '{given} {item}',
    rowSized: '{given} {item}, {size}',
    convPacks: '{given} यानी {n, plural, one {# पैक} other {# पैक}}',
    convAsGiven: 'जैसा दिया गया: {n}',
    convUnclear: 'इकाई साफ़ नहीं: {given} को {n} माना गया है। मात्रा जाँचें',
    noRoom: 'कोई कमरा नहीं बताया गया',
    'skip.variant_unavailable': 'यह अब बिक्री पर नहीं है। इसके लिए कोई दूसरा उत्पाद चुनें',
    'skip.CART_FULL': 'आपकी कार्ट भरी है। चेकआउट करें या कुछ हटाएँ, फिर दोबारा जोड़ें',
    'skip.NOT_OFFERED': 'आप अभी जहाँ हैं, वहाँ कोई विक्रेता इसे नहीं बेचता',
    'skip.QUANTITY_INVALID': 'मात्रा 1 से {max} के बीच होनी चाहिए',
    'skip.CITY_REQUIRED': 'पहले दुकान में अपना शहर चुनें',
    'skip.unit_unclear': 'इसकी इकाई से हम समझ नहीं सके कि कितना खरीदना है। खरीदने की मात्रा डालें',
    'skip.unconfirmed': 'इसे AI ने मिलाया है। पहले उत्पाद जाँचें और मेल की पुष्टि करें',
    'skip.in_other_cart': 'व्यवसाय के किसी और सदस्य की कार्ट में यह पहले से है',
    skipOther: 'कार्ट इसे नहीं ले सका',
    'error.boq_name': 'BOQ को एक नाम दें, ज़्यादा से ज़्यादा {max} अक्षर।',
    'error.boq_rows':
      '1 से {max} पंक्तियाँ जोड़ें, हर एक में एक आइटम और शून्य से ज़्यादा मात्रा हो।',
    'error.boq_choice': 'पंक्ति के लिए कोई उत्पाद चुनें, या इसे छोड़ दें।',
    'error.boq_quantity': 'खरीदने की मात्रा 1 से {max} तक की पूरी संख्या में दें।',
    'error.BOQ_INVALID':
      'BOQ में कुछ सही नहीं है: हर पंक्ति में एक आइटम और शून्य से ज़्यादा मात्रा चाहिए, और टेम्पलेट या बोर्ड अभी भी मौजूद होना चाहिए।',
    'error.NOT_FOUND': 'हमें वह नहीं मिला; शायद उसे हटा दिया गया है। रीफ़्रेश करके फिर कोशिश करें।',
    'error.VARIANT_UNAVAILABLE': 'वह उत्पाद अभी बिक्री पर नहीं है; पंक्ति के लिए कोई दूसरा चुनें।',
    'error.ROW_NOT_MATCHED': 'पहले इस पंक्ति के लिए कोई उत्पाद चुनें, फिर उसकी मात्रा बदलें।',
    'error.SPEC_APPROVED': 'इस उत्पाद का विनिर्देश स्वीकृत है; पहले विकल्प को स्वीकृत करवाएँ।',
    'error.NOTHING_TO_ASSIST':
      'हर पंक्ति पहले ही मिल चुकी है या छोड़ दी गई है; AI से पूछने के लिए कुछ नहीं है।',
    'error.NOTHING_TO_CART':
      'पहले कम से कम एक पंक्ति को किसी उत्पाद से मिलाएँ; पहले से ऑर्डर की गई पंक्तियाँ दोबारा नहीं जुड़तीं।',
    'error.BOQ_LIMIT': 'आपके पास 50 BOQ हैं। जिसकी अब ज़रूरत नहीं, उसे हटाएँ, फिर यह जोड़ें।',
    'error.assist_disabled': 'AI सहायता अभी बंद है। हर पंक्ति के लिए उत्पाद खुद चुनें।',
    'error.assist_quota':
      'AI सहायता का आज बहुत इस्तेमाल हो चुका है; कल फिर कोशिश करें, या खुद चुनें।',
    'error.assist_refused':
      'AI का जवाब इस्तेमाल नहीं हो सका, इसलिए कुछ नहीं बदला। हर पंक्ति के लिए उत्पाद खुद चुनें।',
    'error.assist_failed': 'AI सहायता अभी उपलब्ध नहीं है; कुछ नहीं बदला। बाद में फिर कोशिश करें।',
    workBoxes: '{wastage}% बर्बादी के साथ {given} = {per} वाले {exact} डिब्बे, यानी {n} खरीदने हैं',
    workRolls: '{wastage}% बर्बादी के साथ {given} = {per} वाले {exact} रोल, यानी {n} खरीदने हैं',
    workPacks: '{given} = {per} वाले {exact} पैक, यानी {n} खरीदने हैं',
    fromPage: 'PDF पेज {page}',
    fromSheetLine: 'शीट “{sheet}”, पंक्ति {line}',
    fromLine: 'फ़ाइल की पंक्ति {line}',
    'review.ambiguous_decimal':
      'मात्रा दो तरह पढ़ी जा सकती है (जैसे 1,200 या 1.200)। नीचे सुधार में बताएँ कि आपका मतलब क्या था।',
    'review.heading':
      'मात्रा नहीं है: यह शीर्षक है, या अधूरी लाइन। नीचे इसकी मात्रा दें, या पंक्ति छोड़ दें।',
    'review.duplicate':
      'इस कमरे की एक पिछली पंक्ति जैसी ही लाइन। अगर दो बार लिखी गई हो तो एक छोड़ दें।',
    'review.pdf_draft':
      'AI ने PDF से पढ़ा एक ड्राफ़्ट। फ़ाइल से मिलाएँ, फिर जैसा पढ़ा गया वैसा स्वीकार करें, नीचे सुधारें या छोड़ दें।',
    corrected: '{field}: {before} → {after}',
    'field.item': 'सामान',
    'field.size': 'साइज़',
    'field.quantity': 'मात्रा',
    'field.unit': 'इकाई',
    'field.room': 'कमरा',
    blank: '(खाली)',
    'progress.in_cart': 'आपकी कार्ट में',
    'progress.ordered': 'ऑर्डर हो गया',
    'skip.needs_review': 'यह आपकी जाँच का इंतज़ार कर रही है। नीचे सुधारें, या छोड़ दें',
    'skip.unreviewed_draft': 'यह PDF से पढ़ी गई है। पहले जाँचकर सहेजें',
    'error.boq_correction':
      'पंक्ति में सामान और शून्य से बड़ी मात्रा दें, दशमलव के लिए अल्पविराम नहीं, बिंदु (1200.5); हर मान अपनी लंबाई के भीतर।',
    'error.BOQ_BATCH_GAP':
      'कुछ पंक्तियाँ क्रम से नहीं गईं। पूरा करने के लिए BOQ के पेज पर फ़ाइल फिर से चुनें।',
    'error.BOQ_COMPLETE': 'यह BOQ पूरी है; इसमें और पंक्तियाँ नहीं जुड़तीं।',
    'error.NOTHING_TO_CORRECT': 'पंक्ति में कुछ नहीं बदला।',
    'error.BOQ_CHANGED': 'आपके सुधारते समय BOQ बदल गई। पंक्ति फिर से देखें और दोबारा कोशिश करें।',
    'error.BOQ_CORRECTIONS_LIMIT':
      'इस BOQ में जितने सुधार रखे जा सकते हैं, हो चुके। फ़ाइल से नई BOQ बनाएँ।',
    'error.BOQ_SOURCE_INVALID':
      'फ़ाइल BOQ के साथ नहीं रखी जा सकी। फिर से अपलोड करें, या कॉपी रखने का निशान हटाएँ।',
    convWorked: '{given} यानी {n} खरीदने हैं',
    'error.BOQ_BATCH_CONFLICT':
      'ये पंक्तियाँ पहले किसी दूसरी फ़ाइल से भेजी गई थीं। वही फ़ाइल चुनें जिससे यह BOQ अपलोड हुई थी।',
    'error.BOQ_SOURCE_TAKEN':
      'यह फ़ाइल पहले से किसी दूसरी BOQ के साथ रखी है। इसके लिए फिर से अपलोड करें।',
    acceptedAsRead: 'जैसी पढ़ी गई, वैसी स्वीकार की गई',
    'pdf.disabled': 'PDF पढ़ना अभी बंद है। पंक्तियाँ टाइप या पेस्ट करें।',
    'pdf.quota':
      'आज बहुत सी PDF पढ़ी जा चुकी हैं। कल फिर कोशिश करें, या पंक्तियाँ टाइप या पेस्ट करें।',
    'pdf.refused': 'AI ने यह PDF नहीं पढ़ी। पंक्तियाँ टाइप या पेस्ट करें।',
    'pdf.invalid_output':
      'इस PDF की AI की पढ़ाई इस्तेमाल नहीं हो सकी, इसलिए कोई BOQ नहीं बनी। फिर कोशिश करें, या पंक्तियाँ टाइप या पेस्ट करें।',
    'pdf.failed':
      'PDF अभी पढ़ी नहीं जा सकी, इसलिए कोई BOQ नहीं बनी। बाद में फिर कोशिश करें, या पंक्तियाँ टाइप या पेस्ट करें।',
    'pdf.upload': 'PDF अपलोड नहीं हो सकी। देखें कि वह 10 MB से छोटी है और फिर कोशिश करें।',
    'error.BOQ_PDF_EMPTY':
      'PDF से कोई BOQ पंक्ति नहीं पढ़ी जा सकी, इसलिए कोई BOQ नहीं बनी। पंक्तियाँ टाइप या पेस्ट करें।',
    'error.site_name': 'साइट का नाम 1 से 80 अक्षरों में दें।',
    'error.CONTEXT_NAME_TAKEN': 'व्यवसाय की इसी नाम की एक खुली साइट पहले से है।',
    'error.CONTEXT_INVALID': 'व्यवसाय की कोई खुली साइट चुनें।',
    'error.CONTEXT_LIMIT':
      'व्यवसाय की 200 खुली साइटें हैं। जो पूरी हो गई उसे बंद करें, फिर यह जोड़ें।',
    'error.FORBIDDEN': 'इस व्यवसाय में आपकी भूमिका यह नहीं कर सकती। उसके मालिक से कहें।',
    'progress.in_rfq': 'बोलियों के अनुरोध में माँगी गई',
    'skip.in_rfq': 'बोलियों का एक अनुरोध इसे माँगता है; वहीं से ऑर्डर करें',
    'error.NOTHING_TO_ASK':
      'अभी कोई पंक्ति नहीं माँगी जा सकती: हर पंक्ति बेमेल है, जाँच की प्रतीक्षा में है, या किसी कार्ट, अनुरोध या ऑर्डर में है।',
    'error.rfq_wanted_by': 'जिस तारीख तक चाहिए वह चुनें, कल से आगे की।',
    'error.rfq_note': 'टिप्पणी 1,000 अक्षरों से कम रखें।',
  },
  kn: {
    'status.review': 'ಪರಿಶೀಲಿಸಬೇಕು',
    'status.carted': 'ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿದೆ',
    'status.discarded': 'ಅಳಿಸಲಾಗಿದೆ',
    'source.upload': 'ಅಪ್‌ಲೋಡ್ ಮಾಡಲಾಗಿದೆ',
    'source.template': 'ಟೆಂಪ್ಲೇಟ್‌ನಿಂದ',
    'source.board': 'ಬೋರ್ಡ್‌ನಿಂದ',
    counts: '{rows, plural, one {# ಸಾಲು} other {# ಸಾಲುಗಳು}} · {matched} ಹೊಂದಿಕೆಯಾಗಿವೆ',
    matchAi: 'AI ಹೊಂದಿಸಿದೆ — ಇದನ್ನು ಪರಿಶೀಲಿಸಿ',
    'match.matched': 'ಹೊಂದಿಕೆಯಾಗಿದೆ',
    'match.ambiguous': 'ಒಂದನ್ನು ಆರಿಸಿ',
    'match.unmatched': 'ಹೊಂದಿಕೆ ಇಲ್ಲ',
    'match.left_out': 'ಬಿಡಲಾಗಿದೆ',
    row: '{given} {item}',
    rowSized: '{given} {item}, {size}',
    convPacks: '{given} ಎಂದರೆ {n, plural, one {# ಪ್ಯಾಕ್} other {# ಪ್ಯಾಕ್‌ಗಳು}}',
    convAsGiven: 'ಕೊಟ್ಟಂತೆ: {n}',
    convUnclear: 'ಘಟಕ ಸ್ಪಷ್ಟವಿಲ್ಲ: {given} ಅನ್ನು {n} ಎಂದು ತೆಗೆದುಕೊಳ್ಳಲಾಗಿದೆ. ಪ್ರಮಾಣವನ್ನು ಪರಿಶೀಲಿಸಿ',
    noRoom: 'ಯಾವುದೇ ಕೋಣೆ ನೀಡಿಲ್ಲ',
    'skip.variant_unavailable': 'ಇದು ಈಗ ಮಾರಾಟದಲ್ಲಿಲ್ಲ. ಇದಕ್ಕೆ ಬೇರೆ ಉತ್ಪನ್ನವನ್ನು ಆರಿಸಿ',
    'skip.CART_FULL':
      'ನಿಮ್ಮ ಕಾರ್ಟ್ ತುಂಬಿದೆ. ಚೆಕ್‌ಔಟ್ ಮಾಡಿ ಅಥವಾ ಕೆಲವನ್ನು ತೆಗೆಯಿರಿ, ನಂತರ ಮತ್ತೆ ಸೇರಿಸಿ',
    'skip.NOT_OFFERED': 'ನೀವು ಈಗ ಇರುವಲ್ಲಿ ಯಾವ ಮಾರಾಟಗಾರರೂ ಇದನ್ನು ನೀಡುವುದಿಲ್ಲ',
    'skip.QUANTITY_INVALID': 'ಪ್ರಮಾಣ 1 ರಿಂದ {max} ರ ವರೆಗೆ ಇರಬೇಕು',
    'skip.CITY_REQUIRED': 'ಮೊದಲು ಅಂಗಡಿಯಲ್ಲಿ ನಿಮ್ಮ ನಗರವನ್ನು ಆರಿಸಿ',
    'skip.unit_unclear':
      'ಇದರ ಘಟಕದಿಂದ ಎಷ್ಟು ಖರೀದಿಸಬೇಕು ಎಂದು ನಮಗೆ ಗೊತ್ತಾಗಲಿಲ್ಲ. ಖರೀದಿಸುವ ಪ್ರಮಾಣವನ್ನು ನಮೂದಿಸಿ',
    'skip.unconfirmed':
      'ಇದನ್ನು AI ಹೊಂದಿಸಿದೆ. ಮೊದಲು ಉತ್ಪನ್ನವನ್ನು ಪರಿಶೀಲಿಸಿ ಮತ್ತು ಹೊಂದಿಕೆಯನ್ನು ದೃಢೀಕರಿಸಿ',
    'skip.in_other_cart': 'ವ್ಯವಹಾರದ ಇನ್ನೊಬ್ಬ ಸದಸ್ಯರ ಕಾರ್ಟ್‌ನಲ್ಲಿ ಇದು ಈಗಾಗಲೇ ಇದೆ',
    skipOther: 'ಕಾರ್ಟ್ ಇದನ್ನು ತೆಗೆದುಕೊಳ್ಳಲಾಗಲಿಲ್ಲ',
    'error.boq_name': 'BOQ ಗೆ ಗರಿಷ್ಠ {max} ಅಕ್ಷರಗಳ ಹೆಸರು ನೀಡಿ.',
    'error.boq_rows':
      '1 ರಿಂದ {max} ಸಾಲುಗಳನ್ನು ಸೇರಿಸಿ, ಪ್ರತಿಯೊಂದರಲ್ಲೂ ಒಂದು ವಸ್ತು ಮತ್ತು ಸೊನ್ನೆಗಿಂತ ಹೆಚ್ಚಿನ ಪ್ರಮಾಣ ಇರಲಿ.',
    'error.boq_choice': 'ಸಾಲಿಗೆ ಒಂದು ಉತ್ಪನ್ನ ಆರಿಸಿ, ಅಥವಾ ಅದನ್ನು ಬಿಟ್ಟುಬಿಡಿ.',
    'error.boq_quantity': 'ಖರೀದಿಸುವ ಪ್ರಮಾಣವನ್ನು 1 ರಿಂದ {max} ರ ವರೆಗಿನ ಪೂರ್ಣ ಸಂಖ್ಯೆಯಲ್ಲಿ ನೀಡಿ.',
    'error.BOQ_INVALID':
      'BOQ ನಲ್ಲಿ ಏನೋ ಸರಿಯಿಲ್ಲ: ಪ್ರತಿ ಸಾಲಿಗೆ ಒಂದು ವಸ್ತು ಮತ್ತು ಸೊನ್ನೆಗಿಂತ ಹೆಚ್ಚಿನ ಪ್ರಮಾಣ ಬೇಕು, ಮತ್ತು ಟೆಂಪ್ಲೇಟ್ ಅಥವಾ ಬೋರ್ಡ್ ಇನ್ನೂ ಇರಬೇಕು.',
    'error.NOT_FOUND': 'ಅದು ನಮಗೆ ಸಿಗಲಿಲ್ಲ; ಅದನ್ನು ಅಳಿಸಿರಬಹುದು. ರಿಫ್ರೆಶ್ ಮಾಡಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    'error.VARIANT_UNAVAILABLE': 'ಆ ಉತ್ಪನ್ನ ಈಗ ಮಾರಾಟದಲ್ಲಿಲ್ಲ; ಸಾಲಿಗೆ ಬೇರೊಂದನ್ನು ಆರಿಸಿ.',
    'error.ROW_NOT_MATCHED': 'ಮೊದಲು ಈ ಸಾಲಿಗೆ ಒಂದು ಉತ್ಪನ್ನ ಆರಿಸಿ, ನಂತರ ಅದರ ಪ್ರಮಾಣ ಬದಲಾಯಿಸಿ.',
    'error.SPEC_APPROVED':
      'ಈ ಉತ್ಪನ್ನದ ವಿವರಣೆ ಅನುಮೋದಿತವಾಗಿದೆ; ಮೊದಲು ಬದಲಿ ಉತ್ಪನ್ನಕ್ಕೆ ಅನುಮೋದನೆ ಪಡೆಯಿರಿ.',
    'error.NOTHING_TO_ASSIST':
      'ಪ್ರತಿ ಸಾಲೂ ಈಗಾಗಲೇ ಹೊಂದಿಕೆಯಾಗಿದೆ ಅಥವಾ ಬಿಡಲಾಗಿದೆ; AI ಅನ್ನು ಕೇಳಲು ಏನೂ ಇಲ್ಲ.',
    'error.NOTHING_TO_CART':
      'ಮೊದಲು ಕನಿಷ್ಠ ಒಂದು ಸಾಲನ್ನು ಉತ್ಪನ್ನಕ್ಕೆ ಹೊಂದಿಸಿ; ಈಗಾಗಲೇ ಆರ್ಡರ್ ಮಾಡಿದ ಸಾಲುಗಳು ಮತ್ತೆ ಸೇರುವುದಿಲ್ಲ.',
    'error.BOQ_LIMIT': 'ನಿಮ್ಮ ಬಳಿ 50 BOQ ಗಳಿವೆ. ಇನ್ನು ಬೇಡವಾದ ಒಂದನ್ನು ಅಳಿಸಿ, ನಂತರ ಇದನ್ನು ಸೇರಿಸಿ.',
    'error.assist_disabled': 'AI ಸಹಾಯ ಸದ್ಯಕ್ಕೆ ಆಫ್ ಆಗಿದೆ. ಪ್ರತಿ ಸಾಲಿಗೆ ಉತ್ಪನ್ನವನ್ನು ನೀವೇ ಆರಿಸಿ.',
    'error.assist_quota':
      'AI ಸಹಾಯವನ್ನು ಇಂದು ತುಂಬಾ ಬಳಸಲಾಗಿದೆ; ನಾಳೆ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ, ಅಥವಾ ನೀವೇ ಆರಿಸಿ.',
    'error.assist_refused':
      'AI ಉತ್ತರವನ್ನು ಬಳಸಲಾಗಲಿಲ್ಲ, ಹಾಗಾಗಿ ಏನೂ ಬದಲಾಗಿಲ್ಲ. ಪ್ರತಿ ಸಾಲಿಗೆ ಉತ್ಪನ್ನವನ್ನು ನೀವೇ ಆರಿಸಿ.',
    'error.assist_failed': 'AI ಸಹಾಯ ಸದ್ಯಕ್ಕೆ ಲಭ್ಯವಿಲ್ಲ; ಏನೂ ಬದಲಾಗಿಲ್ಲ. ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    workBoxes:
      '{wastage}% ವ್ಯರ್ಥದೊಂದಿಗೆ {given} = ತಲಾ {per} ರ {exact} ಪೆಟ್ಟಿಗೆಗಳು, ಹಾಗಾಗಿ {n} ಖರೀದಿಸಬೇಕು',
    workRolls:
      '{wastage}% ವ್ಯರ್ಥದೊಂದಿಗೆ {given} = ತಲಾ {per} ರ {exact} ರೋಲ್‌ಗಳು, ಹಾಗಾಗಿ {n} ಖರೀದಿಸಬೇಕು',
    workPacks: '{given} = ತಲಾ {per} ರ {exact} ಪ್ಯಾಕ್‌ಗಳು, ಹಾಗಾಗಿ {n} ಖರೀದಿಸಬೇಕು',
    fromPage: 'PDF ಪುಟ {page}',
    fromSheetLine: 'ಶೀಟ್ “{sheet}”, ಸಾಲು {line}',
    fromLine: 'ಫೈಲ್‌ನ ಸಾಲು {line}',
    'review.ambiguous_decimal':
      'ಪ್ರಮಾಣವನ್ನು ಎರಡು ರೀತಿ ಓದಬಹುದು (1,200 ಅಥವಾ 1.200 ಹಾಗೆ). ಕೆಳಗಿನ ತಿದ್ದುಪಡಿಯಲ್ಲಿ ನೀವು ಏನನ್ನು ಅರ್ಥೈಸಿದ್ದೀರಿ ಎಂದು ಹೇಳಿ.',
    'review.heading':
      'ಪ್ರಮಾಣವಿಲ್ಲ: ಇದು ಶೀರ್ಷಿಕೆ, ಅಥವಾ ಮುಗಿಸಬೇಕಾದ ಸಾಲು. ಕೆಳಗೆ ಅದರ ಪ್ರಮಾಣ ನೀಡಿ, ಅಥವಾ ಸಾಲನ್ನು ಬಿಡಿ.',
    'review.duplicate': 'ಈ ಕೋಣೆಯ ಹಿಂದಿನ ಸಾಲಿನಂತೆಯೇ ಇರುವ ಲೈನ್. ಎರಡು ಬಾರಿ ಬರೆದಿದ್ದರೆ ಒಂದನ್ನು ಬಿಡಿ.',
    'review.pdf_draft':
      'AI PDF ನಿಂದ ಓದಿದ ಕರಡು. ಫೈಲ್‌ನೊಂದಿಗೆ ಹೋಲಿಸಿ, ನಂತರ ಓದಿದಂತೆಯೇ ಒಪ್ಪಿ, ಕೆಳಗೆ ಸರಿಪಡಿಸಿ ಅಥವಾ ಬಿಡಿ.',
    corrected: '{field}: {before} → {after}',
    'field.item': 'ವಸ್ತು',
    'field.size': 'ಗಾತ್ರ',
    'field.quantity': 'ಪ್ರಮಾಣ',
    'field.unit': 'ಘಟಕ',
    'field.room': 'ಕೋಣೆ',
    blank: '(ಖಾಲಿ)',
    'progress.in_cart': 'ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿ',
    'progress.ordered': 'ಆರ್ಡರ್ ಆಗಿದೆ',
    'skip.needs_review': 'ಇದು ನಿಮ್ಮ ಪರಿಶೀಲನೆಗಾಗಿ ಕಾಯುತ್ತಿದೆ. ಕೆಳಗೆ ಸರಿಪಡಿಸಿ, ಅಥವಾ ಬಿಡಿ',
    'skip.unreviewed_draft': 'ಇದನ್ನು PDF ನಿಂದ ಓದಲಾಗಿದೆ. ಮೊದಲು ಪರಿಶೀಲಿಸಿ ಉಳಿಸಿ',
    'error.boq_correction':
      'ಸಾಲಿಗೆ ವಸ್ತು ಮತ್ತು ಸೊನ್ನೆಗಿಂತ ಹೆಚ್ಚಿನ ಪ್ರಮಾಣ ನೀಡಿ, ದಶಮಾಂಶಕ್ಕೆ ಅಲ್ಪವಿರಾಮವಲ್ಲ, ಚುಕ್ಕೆ (1200.5); ಪ್ರತಿ ಮೌಲ್ಯ ಅದರ ಉದ್ದದೊಳಗೆ.',
    'error.BOQ_BATCH_GAP':
      'ಕೆಲವು ಸಾಲುಗಳು ಕ್ರಮವಾಗಿ ಹೋಗಲಿಲ್ಲ. ಮುಗಿಸಲು BOQ ಪುಟದಲ್ಲಿ ಫೈಲ್ ಅನ್ನು ಮತ್ತೆ ಆಯ್ಕೆಮಾಡಿ.',
    'error.BOQ_COMPLETE': 'ಈ BOQ ಪೂರ್ಣವಾಗಿದೆ; ಇದು ಇನ್ನು ಸಾಲುಗಳನ್ನು ತೆಗೆದುಕೊಳ್ಳುವುದಿಲ್ಲ.',
    'error.NOTHING_TO_CORRECT': 'ಸಾಲಿನಲ್ಲಿ ಏನೂ ಬದಲಾಗಿಲ್ಲ.',
    'error.BOQ_CHANGED': 'ನೀವು ಸರಿಪಡಿಸುವಾಗ BOQ ಬದಲಾಯಿತು. ಸಾಲನ್ನು ಮತ್ತೆ ನೋಡಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    'error.BOQ_CORRECTIONS_LIMIT': 'ಈ BOQ ಇಡಬಹುದಾದಷ್ಟು ತಿದ್ದುಪಡಿಗಳಾಗಿವೆ. ಫೈಲ್‌ನಿಂದ ಹೊಸ BOQ ಮಾಡಿ.',
    'error.BOQ_SOURCE_INVALID':
      'ಫೈಲ್ ಅನ್ನು BOQ ಜೊತೆ ಇಡಲು ಆಗಲಿಲ್ಲ. ಮತ್ತೆ ಅಪ್‌ಲೋಡ್ ಮಾಡಿ, ಅಥವಾ ಪ್ರತಿ ಇಡುವ ಗುರುತನ್ನು ತೆಗೆಯಿರಿ.',
    convWorked: '{given} ಎಂದರೆ {n} ಖರೀದಿಸಬೇಕು',
    'error.BOQ_BATCH_CONFLICT':
      'ಆ ಸಾಲುಗಳನ್ನು ಮೊದಲು ಬೇರೆ ಫೈಲ್‌ನಿಂದ ಕಳುಹಿಸಲಾಗಿತ್ತು. ಈ BOQ ಅಪ್‌ಲೋಡ್ ಆದ ಫೈಲ್ ಆಯ್ಕೆಮಾಡಿ.',
    'error.BOQ_SOURCE_TAKEN': 'ಆ ಫೈಲ್ ಈಗಾಗಲೇ ಬೇರೆ BOQ ಜೊತೆ ಇದೆ. ಇದಕ್ಕಾಗಿ ಮತ್ತೆ ಅಪ್‌ಲೋಡ್ ಮಾಡಿ.',
    acceptedAsRead: 'ಓದಿದಂತೆಯೇ ಒಪ್ಪಲಾಗಿದೆ',
    'pdf.disabled': 'PDF ಓದುವುದು ಸದ್ಯಕ್ಕೆ ಆಫ್ ಆಗಿದೆ. ಸಾಲುಗಳನ್ನು ಟೈಪ್ ಅಥವಾ ಪೇಸ್ಟ್ ಮಾಡಿ.',
    'pdf.quota':
      'ಇಂದು ತುಂಬಾ PDF ಗಳನ್ನು ಓದಲಾಗಿದೆ. ನಾಳೆ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ, ಅಥವಾ ಸಾಲುಗಳನ್ನು ಟೈಪ್ ಅಥವಾ ಪೇಸ್ಟ್ ಮಾಡಿ.',
    'pdf.refused': 'AI ಈ PDF ಅನ್ನು ಓದಲಿಲ್ಲ. ಸಾಲುಗಳನ್ನು ಟೈಪ್ ಅಥವಾ ಪೇಸ್ಟ್ ಮಾಡಿ.',
    'pdf.invalid_output':
      'ಈ PDF ನ AI ಓದನ್ನು ಬಳಸಲಾಗಲಿಲ್ಲ, ಹಾಗಾಗಿ BOQ ಮಾಡಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ, ಅಥವಾ ಸಾಲುಗಳನ್ನು ಟೈಪ್ ಅಥವಾ ಪೇಸ್ಟ್ ಮಾಡಿ.',
    'pdf.failed':
      'PDF ಅನ್ನು ಸದ್ಯಕ್ಕೆ ಓದಲಾಗಲಿಲ್ಲ, ಹಾಗಾಗಿ BOQ ಮಾಡಲಿಲ್ಲ. ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ, ಅಥವಾ ಸಾಲುಗಳನ್ನು ಟೈಪ್ ಅಥವಾ ಪೇಸ್ಟ್ ಮಾಡಿ.',
    'pdf.upload': 'PDF ಅಪ್‌ಲೋಡ್ ಆಗಲಿಲ್ಲ. ಅದು 10 MB ಗಿಂತ ಚಿಕ್ಕದಿದೆಯೇ ನೋಡಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    'error.BOQ_PDF_EMPTY':
      'PDF ನಿಂದ ಯಾವುದೇ BOQ ಸಾಲನ್ನು ಓದಲಾಗಲಿಲ್ಲ, ಹಾಗಾಗಿ BOQ ಮಾಡಲಿಲ್ಲ. ಸಾಲುಗಳನ್ನು ಟೈಪ್ ಅಥವಾ ಪೇಸ್ಟ್ ಮಾಡಿ.',
    'error.site_name': 'ಸೈಟ್ ಹೆಸರನ್ನು 1 ರಿಂದ 80 ಅಕ್ಷರಗಳಲ್ಲಿ ನೀಡಿ.',
    'error.CONTEXT_NAME_TAKEN': 'ಆ ಹೆಸರಿನ ತೆರೆದ ಸೈಟ್ ವ್ಯವಹಾರದಲ್ಲಿ ಈಗಾಗಲೇ ಇದೆ.',
    'error.CONTEXT_INVALID': 'ವ್ಯವಹಾರದ ತೆರೆದ ಸೈಟ್ ಒಂದನ್ನು ಆರಿಸಿ.',
    'error.CONTEXT_LIMIT':
      'ವ್ಯವಹಾರದಲ್ಲಿ 200 ತೆರೆದ ಸೈಟ್‌ಗಳಿವೆ. ಮುಗಿದ ಒಂದನ್ನು ಮುಚ್ಚಿ, ನಂತರ ಇದನ್ನು ಸೇರಿಸಿ.',
    'error.FORBIDDEN': 'ಈ ವ್ಯವಹಾರದಲ್ಲಿ ನಿಮ್ಮ ಪಾತ್ರ ಅದನ್ನು ಮಾಡಲಾಗದು. ಅದರ ಮಾಲೀಕರನ್ನು ಕೇಳಿ.',
    'progress.in_rfq': 'ಬಿಡ್‌ಗಳ ವಿನಂತಿಯಲ್ಲಿ ಕೇಳಲಾಗಿದೆ',
    'skip.in_rfq': 'ಬಿಡ್‌ಗಳ ಒಂದು ವಿನಂತಿ ಇದನ್ನು ಕೇಳುತ್ತದೆ; ಅಲ್ಲಿಂದಲೇ ಆರ್ಡರ್ ಮಾಡಿ',
    'error.NOTHING_TO_ASK':
      'ಈಗ ಯಾವುದೇ ಸಾಲನ್ನು ಕೇಳಲಾಗದು: ಪ್ರತಿಯೊಂದೂ ಹೊಂದಿಲ್ಲ, ಪರಿಶೀಲನೆಗೆ ಕಾಯುತ್ತಿದೆ, ಅಥವಾ ಕಾರ್ಟ್, ವಿನಂತಿ ಅಥವಾ ಆರ್ಡರ್‌ನಲ್ಲಿದೆ.',
    'error.rfq_wanted_by': 'ನಿಮಗೆ ಬೇಕಾದ ದಿನಾಂಕವನ್ನು ಆರಿಸಿ, ನಾಳೆಯಿಂದ ಮುಂದೆ.',
    'error.rfq_note': 'ಟಿಪ್ಪಣಿಯನ್ನು 1,000 ಅಕ್ಷರಗಳೊಳಗೆ ಇರಿಸಿ.',
  },
});
