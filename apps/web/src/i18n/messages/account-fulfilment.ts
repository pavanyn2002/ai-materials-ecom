// Site details for deliveries, the freight explained with them, and a shop order's delays, failed
// attempts and extra charges (docs/design/supplier-fulfilment.md F1, F2, F6, F7; plan TD-09).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const accountFulfilment = defineCatalogue('accountFulfilment', {
  en: {
    siteMetaTitle: 'Site details for deliveries',
    siteEyebrow: 'Delivery addresses',
    siteTitle: 'Site details for {label}',
    siteLede:
      'Tell sellers and the carrier how to deliver here. Freight is worked out with these details, and each order keeps the details it was quoted for.',
    siteLink: 'Site details for deliveries<hidden> to {label}</hidden>',
    unloadingBy: 'Who unloads the goods',
    unloadingBuyer: 'My own people unload',
    unloadingSupplier: 'Whoever delivers unloads',
    floor: 'Floor the goods go to',
    floorHint: '0 for the ground floor, -1 for a basement.',
    lift: 'Lift',
    liftNone: 'No lift',
    liftPassenger: 'A passenger lift only',
    liftGoods: 'A goods lift',
    largestVehicle: 'Largest vehicle that reaches the site',
    vehicleTwo: 'A two-wheeler',
    vehicleThree: 'A three-wheeler',
    vehicleMini: 'A mini truck',
    hoursFrom: 'Deliveries taken from',
    hoursTo: 'Deliveries taken until',
    hoursHint: 'Leave both empty if any time suits.',
    instructions: 'How to reach the site and where to unload',
    instructionsHint: 'No names or phone numbers here; the contact is given at checkout.',
    siteSave: 'Save the site details',
    siteSaved: 'Site details saved. New orders are quoted with them.',
    siteChanged: 'These details were changed meanwhile. Check them and save again.',
    siteInvalid:
      'Check the details: the floor must be a whole number, and the site must open before it closes.',
    siteFailed: 'The site details could not be saved. Try again.',
    // A business's site (ops-order-operations.md, FS-01).
    orgSiteTitle: 'Site details for {site}',
    orgSiteBack: 'Sites of {business}',
    orgSiteLede:
      'Tell sellers and the carrier how to deliver to this site of {business}. Freight is worked out with these details, and each order keeps the details it was quoted for.',
    orgSiteReadOnly: 'Only the business’s owners and purchasers change these details.',
    orgSiteLink: 'Site details<hidden> for {site}</hidden>',
    unloadingIncluded:
      'Includes {amount} before GST for unloading by the delivery crew, as this site asks.',
    unloadingByBuyer: 'Your own people unload: unloading is not in the freight.',
    unloadingNotStated:
      'Unloading is not included. Add this address’s site details to have it quoted.',
    unloadingNotOffered: 'Our carrier does not unload here: keep people at the site to unload.',
    unloadingWithSeller:
      'The seller delivers itself. Any charge for unloading is asked for separately and needs your approval.',
    vehicleTooLarge:
      'The vehicle for this load is larger than the site details say reaches it; our team may call you.',
    fulfilmentTitle: 'Delivery updates and extra charges',
    delayed: 'The seller now expects to deliver by {date}. Its reason: {reason}',
    troubleDelay: 'The seller reported a delay. Our team is following it up.',
    troubleFailed: 'A delivery was attempted and could not be completed. Our team will call you.',
    troubleUnavailable:
      'Nobody was at the site to receive a delivery. Our team will call you to arrange it again.',
    extrasTitle: 'Extra charges the seller asked for',
    extrasHint:
      'What you agreed at checkout does not change. Nothing is owed for an extra charge unless you approve it.',
    extraLine: '{kind}: {amount} before GST. The seller’s reason: {reason}',
    kindUnloading: 'Unloading',
    kindWaiting: 'Waiting at the site',
    kindRedelivery: 'Delivering again',
    kindAccess: 'Difficult access',
    kindOther: 'Other',
    statusProposed: 'Waiting for your decision',
    statusApproved: 'You approved it',
    statusDeclined: 'You declined it',
    approve: 'Approve<hidden> {amount} for {kind}</hidden>',
    decline: 'Decline<hidden> {amount} for {kind}</hidden>',
    extraApproved: 'Extra charge approved. The seller is told.',
    extraDeclined: 'Extra charge declined. Nothing is owed for it.',
    extraDecided: 'That extra charge was already decided or withdrawn.',
    extraFailed: 'That could not be done. Try again.',
    // TD-19 (handover.md V6, V7, P1–P6, H1–H6): vehicles, store pickup and proof of handover.
    vehiclePickup: 'A pickup truck',
    vehicleTruck: 'A truck',
    vehicleReview: 'Before it leaves, the vehicle is checked: {reasons}.',
    vehicleUnsuitable:
      'As it stands, no vehicle we can send brings this to the site: {reasons}. Our team may call you; you can change the site details or the order.',
    vehicleReason:
      '{reason, select, load_unknown {the size of some goods is not known} site_not_stated {the site has not said which vehicle reaches it} heavy_piece {a piece is too heavy to unload by hand} long_piece_stairs {a long piece goes up stairs} no_vehicle_carries {no one vehicle carries it all} site_too_small {it needs a larger vehicle than reaches the site} vehicle_too_small {the vehicle is too small for it} other {the vehicle is larger than reaches the site}}',
    handoverTitle: 'Handover',
    handoverLine:
      '{what, select, part {A part was delivered} pickup {Collected at the counter} other {Delivered}} on {when} to {who}, {how, select, code {checked by code} signature {signed for} other {with photos}}.',
    handoverId: 'They showed a document ending {last4}.',
    disputed: 'You said something is wrong on {date}. Our team is looking into it.',
    disputeSummary: 'Something wrong with this handover?',
    disputeReason: 'What is wrong',
    disputeSubmit: 'Tell our team',
    bookingTitle: 'Your pickup from the store',
    bookingLede:
      'Choose when you come and who collects. Only the person you name collects, against your pickup code; bring the document you name.',
    bookingNow: 'Booked for {date}, {from} to {to}. {who} collects.',
    bookingYou: 'You',
    bookingCancelledNow:
      'You cancelled this booking. The goods wait at the store; book again when you can.',
    changesLeft:
      '{n, plural, =0 {This booking cannot be changed again.} one {You can change it # more time.} other {You can change it # more times.}}',
    bookingDate: 'Day',
    bookingFrom: 'From',
    bookingTo: 'Until',
    collectorSelf: 'I collect myself',
    collectorOther: 'Someone else collects',
    collectorName: 'Their name',
    collectorPhone: 'Their mobile number',
    idKind: 'The identity document they bring',
    idNone: 'None',
    idLast4: 'Its last four letters or digits',
    idLast4Hint: 'Only the last four: never the whole number.',
    idOption:
      '{kind, select, aadhaar {Aadhaar} driving_licence {Driving licence} voter_id {Voter ID} pan {PAN card} passport {Passport} employee_id {Employee ID} other {Another photo ID}}',
    vehicleYours: 'Your vehicle',
    vehicleNumber: 'Its registration number',
    bookingSave: 'Book the pickup',
    bookingCancel: 'Cancel the booking',
    bookedNotice: 'Pickup booked. Bring your pickup code when you come.',
    unbookedNotice: 'Booking cancelled. The goods wait at the store.',
    disputedNotice: 'Thank you. Our team will look into it and call you.',
    bookingChanged: 'The booking changed meanwhile. Check it and try again.',
    bookingUsed: 'This booking cannot be changed again; contact support.',
    bookingInvalid:
      'Check the booking: a day within the next two weeks, a time when the store is open, and the collector’s name and document.',
    disputeClosed: 'The time to dispute this handover has passed; contact support.',
    handoverFailed: 'That could not be done. Try again.',
    // TD-24 (shared-transport.md S3, S10, S13, S14): one vehicle for several suppliers.
    shareTitle: 'Share one vehicle',
    shareLede:
      'These suppliers agreed to send their goods to your site in one vehicle, collected in turn on {date}. Each order stays its own: its own delivery proof, receipt, refund and return.',
    shareVehicle: 'Vehicle: {vehicle}.',
    shareStop:
      '{seq}. {seller}: collected {from}–{to}. Its share of the freight: {share} before GST, instead of {own} on its own.',
    shareRule:
      '{rule, select, weight {The freight is shared by each supplier’s weight.} volume {The freight is shared by each supplier’s volume.} value {The freight is shared by the value of each supplier’s goods.} other {The freight is shared equally.}}',
    shareTotal:
      'Freight for the shared vehicle: {trip} before GST, instead of {own}. You save {saving}.',
    shareTick: 'Send these in one shared vehicle',
    shareHint:
      'Your other goods travel as before. If one supplier cancels, only its own share is refunded; the others pay what is shown here.',
    shareUpdate: 'Update the freight',
    shareUnavailable: 'One shared vehicle is not on offer for this order: {reasons}.',
    shareReason:
      '{reason, select, pickup_out_of_city {a supplier ships from another city} too_few_suppliers {fewer than two of its suppliers share vehicles} too_many_stops {it has more suppliers than one vehicle collects from} load_unknown {the size of some goods is not known} over_capacity {it is more than one vehicle carries} site_too_small {it needs a larger vehicle than reaches the site} timing {the goods are not ready close enough together} windows {the pickups do not fit in one day} not_serviceable {our carrier does not serve the trip} no_saving {sharing would not save enough} other {a supplier would pay more than on its own}}',
    tripTitle: 'Shared vehicle',
    tripLede:
      'One vehicle collects from {count} suppliers on {date}. Freight: {trip} before GST, shared as you agreed. {status}',
    tripStatus:
      '{status, select, planned {Planned.} under_way {On its way.} done {Delivered.} other {Cancelled.}}',
    tripStop: '{seq}. {seller}, {from}–{to}: share {share} before GST. {status}',
    stopStatus:
      '{status, select, awaiting_acceptance {Waiting for the supplier to accept.} booked {Booked on the shared vehicle.} off_trip {Coming on another day, at the same share.} collected {Collected.} delivered {Delivered.} other {Cancelled: its share is refunded with its order.}}',
  },
  hi: {
    siteMetaTitle: 'डिलीवरी के लिए साइट का विवरण',
    siteEyebrow: 'डिलीवरी के पते',
    siteTitle: '{label} के लिए साइट का विवरण',
    siteLede:
      'विक्रेताओं और कैरियर को बताएँ कि यहाँ डिलीवरी कैसे करनी है। भाड़ा इन्हीं विवरणों से तय होता है, और हर ऑर्डर वही विवरण रखता है जिन पर उसका भाव दिया गया था।',
    siteLink: 'डिलीवरी के लिए साइट का विवरण<hidden> ({label})</hidden>',
    unloadingBy: 'सामान कौन उतारेगा',
    unloadingBuyer: 'मेरे अपने लोग उतारेंगे',
    unloadingSupplier: 'डिलीवरी करने वाले उतारेंगे',
    floor: 'सामान किस मंज़िल पर जाएगा',
    floorHint: 'भूतल के लिए 0, बेसमेंट के लिए -1 लिखें।',
    lift: 'लिफ़्ट',
    liftNone: 'लिफ़्ट नहीं है',
    liftPassenger: 'केवल यात्री लिफ़्ट',
    liftGoods: 'माल लिफ़्ट',
    largestVehicle: 'साइट तक पहुँचने वाला सबसे बड़ा वाहन',
    vehicleTwo: 'दोपहिया',
    vehicleThree: 'तिपहिया',
    vehicleMini: 'मिनी ट्रक',
    hoursFrom: 'डिलीवरी इस समय से ली जाती है',
    hoursTo: 'डिलीवरी इस समय तक ली जाती है',
    hoursHint: 'कोई भी समय चले तो दोनों खाली छोड़ें।',
    instructions: 'साइट तक कैसे पहुँचें और सामान कहाँ उतारें',
    instructionsHint: 'यहाँ नाम या फ़ोन नंबर न लिखें; संपर्क चेकआउट पर दिया जाता है।',
    siteSave: 'साइट का विवरण सेव करें',
    siteSaved: 'साइट का विवरण सेव हो गया। नए ऑर्डर का भाव इसी से तय होगा।',
    siteChanged: 'इस बीच ये विवरण बदल दिए गए। इन्हें जाँचकर फिर सेव करें।',
    siteInvalid:
      'विवरण जाँचें: मंज़िल पूर्ण संख्या होनी चाहिए, और साइट खुलने का समय बंद होने से पहले होना चाहिए।',
    siteFailed: 'साइट का विवरण सेव नहीं हो सका। फिर कोशिश करें।',
    orgSiteTitle: '{site} के लिए साइट का विवरण',
    orgSiteBack: '{business} की साइटें',
    orgSiteLede:
      'विक्रेताओं और कैरियर को बताएँ कि {business} की इस साइट पर डिलीवरी कैसे करें। भाड़ा इन्हीं विवरणों से तय होता है, और हर ऑर्डर वही विवरण रखता है जिन पर उसका भाव दिया गया था।',
    orgSiteReadOnly: 'ये विवरण केवल व्यवसाय के मालिक और खरीदार बदल सकते हैं।',
    orgSiteLink: 'साइट का विवरण<hidden> ({site})</hidden>',
    unloadingIncluded:
      'इसमें डिलीवरी दल द्वारा सामान उतारने के लिए GST से पहले {amount} शामिल हैं, जैसा इस साइट ने माँगा है।',
    unloadingByBuyer: 'आपके अपने लोग सामान उतारेंगे: उतराई भाड़े में शामिल नहीं है।',
    unloadingNotStated: 'उतराई शामिल नहीं है। इसका भाव पाने के लिए इस पते का साइट विवरण जोड़ें।',
    unloadingNotOffered: 'हमारा कैरियर यहाँ सामान नहीं उतारता: उतारने के लिए साइट पर लोग रखें।',
    unloadingWithSeller:
      'विक्रेता ख़ुद डिलीवरी करता है। उतराई का कोई भी शुल्क अलग से माँगा जाता है और उसके लिए आपकी मंज़ूरी चाहिए।',
    vehicleTooLarge:
      'इस माल का वाहन उससे बड़ा है जो साइट विवरण के अनुसार वहाँ पहुँच सकता है; हमारी टीम आपको फ़ोन कर सकती है।',
    fulfilmentTitle: 'डिलीवरी की जानकारी और अतिरिक्त शुल्क',
    delayed: 'विक्रेता को अब {date} तक डिलीवरी की उम्मीद है। उसका कारण: {reason}',
    troubleDelay: 'विक्रेता ने देरी की सूचना दी है। हमारी टीम इस पर नज़र रख रही है।',
    troubleFailed: 'डिलीवरी की कोशिश की गई पर वह पूरी नहीं हो सकी। हमारी टीम आपको फ़ोन करेगी।',
    troubleUnavailable:
      'डिलीवरी लेने के लिए साइट पर कोई नहीं था। इसे दोबारा तय करने के लिए हमारी टीम आपको फ़ोन करेगी।',
    extrasTitle: 'विक्रेता द्वारा माँगे गए अतिरिक्त शुल्क',
    extrasHint:
      'चेकआउट पर जो तय हुआ वह नहीं बदलता। जब तक आप मंज़ूर न करें, किसी अतिरिक्त शुल्क के लिए कुछ भी देय नहीं है।',
    extraLine: '{kind}: GST से पहले {amount}। विक्रेता का कारण: {reason}',
    kindUnloading: 'उतराई',
    kindWaiting: 'साइट पर इंतज़ार',
    kindRedelivery: 'दोबारा डिलीवरी',
    kindAccess: 'कठिन पहुँच',
    kindOther: 'अन्य',
    statusProposed: 'आपके निर्णय का इंतज़ार है',
    statusApproved: 'आपने इसे मंज़ूर किया',
    statusDeclined: 'आपने इसे नामंज़ूर किया',
    approve: 'मंज़ूर करें<hidden> ({kind} के लिए {amount})</hidden>',
    decline: 'नामंज़ूर करें<hidden> ({kind} के लिए {amount})</hidden>',
    extraApproved: 'अतिरिक्त शुल्क मंज़ूर हुआ। विक्रेता को बता दिया गया है।',
    extraDeclined: 'अतिरिक्त शुल्क नामंज़ूर हुआ। इसके लिए कुछ भी देय नहीं है।',
    extraDecided: 'उस अतिरिक्त शुल्क पर पहले ही निर्णय हो चुका है या वह वापस ले लिया गया है।',
    extraFailed: 'यह नहीं हो सका। फिर कोशिश करें।',
    // TD-19: मशीन ड्राफ़्ट।
    vehiclePickup: 'पिकअप ट्रक',
    vehicleTruck: 'ट्रक',
    vehicleReview: 'रवाना होने से पहले वाहन जाँचा जाता है: {reasons}।',
    vehicleUnsuitable:
      'अभी कोई भी वाहन इसे साइट तक नहीं ला सकता: {reasons}। हमारी टीम आपको फ़ोन कर सकती है; आप साइट का विवरण या ऑर्डर बदल सकते हैं।',
    vehicleReason:
      '{reason, select, load_unknown {कुछ सामान का आकार पता नहीं है} site_not_stated {साइट ने नहीं बताया कि कौन-सा वाहन वहाँ पहुँचता है} heavy_piece {एक नग हाथ से उतारने के लिए बहुत भारी है} long_piece_stairs {एक लंबा नग सीढ़ियों से ऊपर जाता है} no_vehicle_carries {कोई एक वाहन पूरा माल नहीं ले जा सकता} site_too_small {इसके लिए साइट तक पहुँचने वाले वाहन से बड़ा वाहन चाहिए} vehicle_too_small {वाहन इसके लिए छोटा है} other {वाहन साइट तक पहुँचने वाले वाहन से बड़ा है}}',
    handoverTitle: 'सौंपना',
    handoverLine:
      '{what, select, part {एक हिस्सा डिलीवर हुआ} pickup {काउंटर से लिया गया} other {डिलीवर हुआ}} {when} को {who} को, {how, select, code {कोड से जाँचा गया} signature {हस्ताक्षर के साथ} other {फ़ोटो के साथ}}।',
    handoverId: 'उन्होंने एक दस्तावेज़ दिखाया जिसके अंत में {last4} है।',
    disputed: 'आपने {date} को बताया कि कुछ ग़लत है। हमारी टीम इसे देख रही है।',
    disputeSummary: 'इस सौंपने में कुछ ग़लत है?',
    disputeReason: 'क्या ग़लत है',
    disputeSubmit: 'हमारी टीम को बताएँ',
    bookingTitle: 'स्टोर से आपका पिकअप',
    bookingLede:
      'चुनें कि आप कब आएँगे और कौन लेगा। आपके पिकअप कोड पर केवल वही व्यक्ति सामान लेगा जिसका नाम आप देंगे; बताया गया दस्तावेज़ साथ लाएँ।',
    bookingNow: '{date} को {from} से {to} तक के लिए बुक है। {who} सामान लेंगे।',
    bookingYou: 'आप',
    bookingCancelledNow:
      'आपने यह बुकिंग रद्द कर दी। सामान स्टोर पर इंतज़ार करेगा; जब हो सके फिर बुक करें।',
    changesLeft:
      '{n, plural, =0 {यह बुकिंग फिर नहीं बदली जा सकती।} one {आप इसे # बार और बदल सकते हैं।} other {आप इसे # बार और बदल सकते हैं।}}',
    bookingDate: 'दिन',
    bookingFrom: 'से',
    bookingTo: 'तक',
    collectorSelf: 'मैं ख़ुद लूँगा',
    collectorOther: 'कोई और लेगा',
    collectorName: 'उनका नाम',
    collectorPhone: 'उनका मोबाइल नंबर',
    idKind: 'वे कौन-सा पहचान दस्तावेज़ लाएँगे',
    idNone: 'कोई नहीं',
    idLast4: 'उसके आख़िरी चार अक्षर या अंक',
    idLast4Hint: 'केवल आख़िरी चार: पूरा नंबर कभी नहीं।',
    idOption:
      '{kind, select, aadhaar {आधार} driving_licence {ड्राइविंग लाइसेंस} voter_id {वोटर आईडी} pan {पैन कार्ड} passport {पासपोर्ट} employee_id {कर्मचारी आईडी} other {कोई और फ़ोटो पहचान पत्र}}',
    vehicleYours: 'आपका वाहन',
    vehicleNumber: 'उसका रजिस्ट्रेशन नंबर',
    bookingSave: 'पिकअप बुक करें',
    bookingCancel: 'बुकिंग रद्द करें',
    bookedNotice: 'पिकअप बुक हो गया। आते समय अपना पिकअप कोड साथ लाएँ।',
    unbookedNotice: 'बुकिंग रद्द हो गई। सामान स्टोर पर इंतज़ार करेगा।',
    disputedNotice: 'धन्यवाद। हमारी टीम इसे देखेगी और आपको फ़ोन करेगी।',
    bookingChanged: 'इस बीच बुकिंग बदल गई। इसे जाँचकर फिर कोशिश करें।',
    bookingUsed: 'यह बुकिंग फिर नहीं बदली जा सकती; सहायता से संपर्क करें।',
    bookingInvalid:
      'बुकिंग जाँचें: अगले दो हफ़्तों में कोई दिन, स्टोर खुले रहने का समय, और लेने वाले का नाम और दस्तावेज़।',
    disputeClosed: 'इस सौंपने पर आपत्ति का समय निकल गया; सहायता से संपर्क करें।',
    handoverFailed: 'यह नहीं हो सका। फिर कोशिश करें।',
    shareTitle: 'एक ही गाड़ी साझा करें',
    shareLede:
      'ये आपूर्तिकर्ता अपना सामान एक ही गाड़ी में आपकी साइट पर भेजने को तैयार हैं, जो {date} को बारी-बारी से सामान उठाएगी। हर ऑर्डर अपना ही रहता है: उसकी अपनी डिलीवरी का सबूत, रसीद, रिफ़ंड और वापसी।',
    shareVehicle: 'गाड़ी: {vehicle}।',
    shareStop:
      '{seq}. {seller}: {from}–{to} के बीच उठाया जाएगा। भाड़े में इसका हिस्सा: GST से पहले {share}, अकेले भेजने पर {own} की जगह।',
    shareRule:
      '{rule, select, weight {भाड़ा हर आपूर्तिकर्ता के वज़न के हिसाब से बाँटा जाता है।} volume {भाड़ा हर आपूर्तिकर्ता के आयतन के हिसाब से बाँटा जाता है।} value {भाड़ा हर आपूर्तिकर्ता के सामान के मूल्य के हिसाब से बाँटा जाता है।} other {भाड़ा बराबर बाँटा जाता है।}}',
    shareTotal: 'साझा गाड़ी का भाड़ा: GST से पहले {trip}, {own} की जगह। आपकी बचत {saving}।',
    shareTick: 'इन्हें एक साझा गाड़ी में भेजें',
    shareHint:
      'आपका बाकी सामान पहले की तरह आता है। अगर कोई आपूर्तिकर्ता रद्द करता है, तो केवल उसका हिस्सा लौटाया जाता है; बाकी यहाँ दिखाई गई राशि ही देते हैं।',
    shareUpdate: 'भाड़ा अपडेट करें',
    shareUnavailable: 'इस ऑर्डर के लिए एक साझा गाड़ी उपलब्ध नहीं है: {reasons}।',
    shareReason:
      '{reason, select, pickup_out_of_city {एक आपूर्तिकर्ता दूसरे शहर से भेजता है} too_few_suppliers {इसके दो से कम आपूर्तिकर्ता गाड़ी साझा करते हैं} too_many_stops {इसमें एक गाड़ी से ज़्यादा आपूर्तिकर्ता हैं} load_unknown {कुछ सामान का आकार पता नहीं है} over_capacity {यह एक गाड़ी की क्षमता से ज़्यादा है} site_too_small {इसके लिए साइट तक पहुँचने वाली गाड़ी से बड़ी गाड़ी चाहिए} timing {सामान एक साथ तैयार नहीं होता} windows {सारे पिकअप एक दिन में नहीं हो पाते} not_serviceable {हमारा कैरियर यह यात्रा नहीं करता} no_saving {साझा करने से पर्याप्त बचत नहीं होगी} other {एक आपूर्तिकर्ता को अकेले से ज़्यादा देना पड़ेगा}}',
    tripTitle: 'साझा गाड़ी',
    tripLede:
      'एक गाड़ी {date} को {count} आपूर्तिकर्ताओं से सामान उठाती है। भाड़ा: GST से पहले {trip}, आपकी सहमति के अनुसार बाँटा गया। {status}',
    tripStatus:
      '{status, select, planned {योजना बनी है।} under_way {रास्ते में है।} done {डिलीवर हो गया।} other {रद्द।}}',
    tripStop: '{seq}. {seller}, {from}–{to}: हिस्सा GST से पहले {share}। {status}',
    stopStatus:
      '{status, select, awaiting_acceptance {आपूर्तिकर्ता की स्वीकृति का इंतज़ार है।} booked {साझा गाड़ी में बुक है।} off_trip {दूसरे दिन आएगा, उसी हिस्से पर।} collected {उठा लिया गया।} delivered {डिलीवर हो गया।} other {रद्द: इसका हिस्सा इसके ऑर्डर के साथ लौटाया जाता है।}}',
  },
  kn: {
    siteMetaTitle: 'ಡೆಲಿವರಿಗಾಗಿ ಸೈಟ್ ವಿವರಗಳು',
    siteEyebrow: 'ಡೆಲಿವರಿ ವಿಳಾಸಗಳು',
    siteTitle: '{label} ಗಾಗಿ ಸೈಟ್ ವಿವರಗಳು',
    siteLede:
      'ಇಲ್ಲಿ ಹೇಗೆ ಡೆಲಿವರಿ ಮಾಡಬೇಕು ಎಂದು ಮಾರಾಟಗಾರರಿಗೆ ಮತ್ತು ಕ್ಯಾರಿಯರ್‌ಗೆ ತಿಳಿಸಿ. ಸಾಗಣೆ ಶುಲ್ಕವನ್ನು ಈ ವಿವರಗಳಿಂದ ಲೆಕ್ಕಹಾಕಲಾಗುತ್ತದೆ, ಮತ್ತು ಪ್ರತಿ ಆರ್ಡರ್ ತನಗೆ ದರ ನೀಡಿದ ವಿವರಗಳನ್ನೇ ಉಳಿಸಿಕೊಳ್ಳುತ್ತದೆ.',
    siteLink: 'ಡೆಲಿವರಿಗಾಗಿ ಸೈಟ್ ವಿವರಗಳು<hidden> ({label})</hidden>',
    unloadingBy: 'ಸರಕನ್ನು ಯಾರು ಇಳಿಸುತ್ತಾರೆ',
    unloadingBuyer: 'ನನ್ನ ಸ್ವಂತ ಜನರು ಇಳಿಸುತ್ತಾರೆ',
    unloadingSupplier: 'ಡೆಲಿವರಿ ಮಾಡುವವರು ಇಳಿಸುತ್ತಾರೆ',
    floor: 'ಸರಕು ಹೋಗುವ ಮಹಡಿ',
    floorHint: 'ನೆಲಮಹಡಿಗೆ 0, ನೆಲಮಾಳಿಗೆಗೆ -1 ಎಂದು ಬರೆಯಿರಿ.',
    lift: 'ಲಿಫ್ಟ್',
    liftNone: 'ಲಿಫ್ಟ್ ಇಲ್ಲ',
    liftPassenger: 'ಪ್ರಯಾಣಿಕರ ಲಿಫ್ಟ್ ಮಾತ್ರ',
    liftGoods: 'ಸರಕು ಲಿಫ್ಟ್',
    largestVehicle: 'ಸೈಟ್ ತಲುಪಬಲ್ಲ ಅತಿ ದೊಡ್ಡ ವಾಹನ',
    vehicleTwo: 'ದ್ವಿಚಕ್ರ ವಾಹನ',
    vehicleThree: 'ತ್ರಿಚಕ್ರ ವಾಹನ',
    vehicleMini: 'ಮಿನಿ ಟ್ರಕ್',
    hoursFrom: 'ಈ ಸಮಯದಿಂದ ಡೆಲಿವರಿ ಸ್ವೀಕರಿಸಲಾಗುತ್ತದೆ',
    hoursTo: 'ಈ ಸಮಯದವರೆಗೆ ಡೆಲಿವರಿ ಸ್ವೀಕರಿಸಲಾಗುತ್ತದೆ',
    hoursHint: 'ಯಾವ ಸಮಯವಾದರೂ ಆಗುವುದಾದರೆ ಎರಡನ್ನೂ ಖಾಲಿ ಬಿಡಿ.',
    instructions: 'ಸೈಟ್ ತಲುಪುವುದು ಹೇಗೆ ಮತ್ತು ಸರಕನ್ನು ಎಲ್ಲಿ ಇಳಿಸಬೇಕು',
    instructionsHint:
      'ಇಲ್ಲಿ ಹೆಸರು ಅಥವಾ ಫೋನ್ ಸಂಖ್ಯೆ ಬರೆಯಬೇಡಿ; ಸಂಪರ್ಕವನ್ನು ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ನೀಡಲಾಗುತ್ತದೆ.',
    siteSave: 'ಸೈಟ್ ವಿವರಗಳನ್ನು ಉಳಿಸಿ',
    siteSaved: 'ಸೈಟ್ ವಿವರಗಳನ್ನು ಉಳಿಸಲಾಗಿದೆ. ಹೊಸ ಆರ್ಡರ್‌ಗಳಿಗೆ ಇವುಗಳಿಂದ ದರ ನೀಡಲಾಗುತ್ತದೆ.',
    siteChanged: 'ಈ ನಡುವೆ ಈ ವಿವರಗಳನ್ನು ಬದಲಿಸಲಾಗಿದೆ. ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಉಳಿಸಿ.',
    siteInvalid:
      'ವಿವರಗಳನ್ನು ಪರಿಶೀಲಿಸಿ: ಮಹಡಿ ಪೂರ್ಣ ಸಂಖ್ಯೆಯಾಗಿರಬೇಕು, ಮತ್ತು ಸೈಟ್ ತೆರೆಯುವ ಸಮಯ ಮುಚ್ಚುವ ಸಮಯಕ್ಕಿಂತ ಮೊದಲಿರಬೇಕು.',
    siteFailed: 'ಸೈಟ್ ವಿವರಗಳನ್ನು ಉಳಿಸಲಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    orgSiteTitle: '{site} ಗಾಗಿ ಸೈಟ್ ವಿವರಗಳು',
    orgSiteBack: '{business} ನ ಸೈಟ್‌ಗಳು',
    orgSiteLede:
      '{business} ನ ಈ ಸೈಟ್‌ಗೆ ಹೇಗೆ ಡೆಲಿವರಿ ಮಾಡಬೇಕು ಎಂದು ಮಾರಾಟಗಾರರು ಮತ್ತು ಕ್ಯಾರಿಯರ್‌ಗೆ ತಿಳಿಸಿ. ಸಾಗಣೆ ವೆಚ್ಚವನ್ನು ಈ ವಿವರಗಳಿಂದ ಲೆಕ್ಕ ಹಾಕಲಾಗುತ್ತದೆ, ಮತ್ತು ಪ್ರತಿ ಆರ್ಡರ್ ತನ್ನ ದರಕ್ಕೆ ಬಳಸಿದ ವಿವರಗಳನ್ನೇ ಉಳಿಸಿಕೊಳ್ಳುತ್ತದೆ.',
    orgSiteReadOnly: 'ಈ ವಿವರಗಳನ್ನು ವ್ಯವಹಾರದ ಮಾಲೀಕರು ಮತ್ತು ಖರೀದಿದಾರರು ಮಾತ್ರ ಬದಲಾಯಿಸಬಹುದು.',
    orgSiteLink: 'ಸೈಟ್ ವಿವರಗಳು<hidden> ({site})</hidden>',
    unloadingIncluded:
      'ಈ ಸೈಟ್ ಕೇಳಿದಂತೆ, ಡೆಲಿವರಿ ತಂಡ ಸರಕು ಇಳಿಸಲು GST ಗೆ ಮೊದಲು {amount} ಇದರಲ್ಲಿ ಸೇರಿದೆ.',
    unloadingByBuyer: 'ನಿಮ್ಮ ಸ್ವಂತ ಜನರು ಇಳಿಸುತ್ತಾರೆ: ಇಳಿಸುವ ಶುಲ್ಕ ಸಾಗಣೆ ಶುಲ್ಕದಲ್ಲಿ ಸೇರಿಲ್ಲ.',
    unloadingNotStated: 'ಇಳಿಸುವಿಕೆ ಸೇರಿಲ್ಲ. ಅದಕ್ಕೆ ದರ ಪಡೆಯಲು ಈ ವಿಳಾಸದ ಸೈಟ್ ವಿವರಗಳನ್ನು ಸೇರಿಸಿ.',
    unloadingNotOffered: 'ನಮ್ಮ ಕ್ಯಾರಿಯರ್ ಇಲ್ಲಿ ಸರಕು ಇಳಿಸುವುದಿಲ್ಲ: ಇಳಿಸಲು ಸೈಟ್‌ನಲ್ಲಿ ಜನರನ್ನು ಇರಿಸಿ.',
    unloadingWithSeller:
      'ಮಾರಾಟಗಾರರೇ ಡೆಲಿವರಿ ಮಾಡುತ್ತಾರೆ. ಇಳಿಸುವಿಕೆಗೆ ಯಾವುದೇ ಶುಲ್ಕವನ್ನು ಪ್ರತ್ಯೇಕವಾಗಿ ಕೇಳಲಾಗುತ್ತದೆ ಮತ್ತು ಅದಕ್ಕೆ ನಿಮ್ಮ ಒಪ್ಪಿಗೆ ಬೇಕು.',
    vehicleTooLarge:
      'ಈ ಸರಕಿನ ವಾಹನವು ಸೈಟ್ ವಿವರಗಳ ಪ್ರಕಾರ ಅಲ್ಲಿಗೆ ತಲುಪಬಲ್ಲ ವಾಹನಕ್ಕಿಂತ ದೊಡ್ಡದು; ನಮ್ಮ ತಂಡ ನಿಮಗೆ ಕರೆ ಮಾಡಬಹುದು.',
    fulfilmentTitle: 'ಡೆಲಿವರಿ ಮಾಹಿತಿ ಮತ್ತು ಹೆಚ್ಚುವರಿ ಶುಲ್ಕಗಳು',
    delayed: 'ಮಾರಾಟಗಾರರು ಈಗ {date} ರೊಳಗೆ ಡೆಲಿವರಿ ನಿರೀಕ್ಷಿಸುತ್ತಾರೆ. ಅವರ ಕಾರಣ: {reason}',
    troubleDelay: 'ಮಾರಾಟಗಾರರು ವಿಳಂಬವನ್ನು ತಿಳಿಸಿದ್ದಾರೆ. ನಮ್ಮ ತಂಡ ಇದನ್ನು ಗಮನಿಸುತ್ತಿದೆ.',
    troubleFailed:
      'ಡೆಲಿವರಿಗೆ ಪ್ರಯತ್ನಿಸಲಾಯಿತು ಆದರೆ ಅದು ಪೂರ್ಣಗೊಳ್ಳಲಿಲ್ಲ. ನಮ್ಮ ತಂಡ ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತದೆ.',
    troubleUnavailable:
      'ಡೆಲಿವರಿ ಸ್ವೀಕರಿಸಲು ಸೈಟ್‌ನಲ್ಲಿ ಯಾರೂ ಇರಲಿಲ್ಲ. ಅದನ್ನು ಮತ್ತೆ ವ್ಯವಸ್ಥೆ ಮಾಡಲು ನಮ್ಮ ತಂಡ ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತದೆ.',
    extrasTitle: 'ಮಾರಾಟಗಾರರು ಕೇಳಿದ ಹೆಚ್ಚುವರಿ ಶುಲ್ಕಗಳು',
    extrasHint:
      'ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ನೀವು ಒಪ್ಪಿದ್ದು ಬದಲಾಗುವುದಿಲ್ಲ. ನೀವು ಒಪ್ಪುವವರೆಗೆ ಹೆಚ್ಚುವರಿ ಶುಲ್ಕಕ್ಕೆ ಏನೂ ಬಾಕಿಯಿಲ್ಲ.',
    extraLine: '{kind}: GST ಗೆ ಮೊದಲು {amount}. ಮಾರಾಟಗಾರರ ಕಾರಣ: {reason}',
    kindUnloading: 'ಇಳಿಸುವಿಕೆ',
    kindWaiting: 'ಸೈಟ್‌ನಲ್ಲಿ ಕಾಯುವಿಕೆ',
    kindRedelivery: 'ಮತ್ತೆ ಡೆಲಿವರಿ',
    kindAccess: 'ಕಷ್ಟದ ಪ್ರವೇಶ',
    kindOther: 'ಇತರೆ',
    statusProposed: 'ನಿಮ್ಮ ನಿರ್ಧಾರಕ್ಕಾಗಿ ಕಾಯುತ್ತಿದೆ',
    statusApproved: 'ನೀವು ಇದನ್ನು ಒಪ್ಪಿದ್ದೀರಿ',
    statusDeclined: 'ನೀವು ಇದನ್ನು ನಿರಾಕರಿಸಿದ್ದೀರಿ',
    approve: 'ಒಪ್ಪಿ<hidden> ({kind} ಗಾಗಿ {amount})</hidden>',
    decline: 'ನಿರಾಕರಿಸಿ<hidden> ({kind} ಗಾಗಿ {amount})</hidden>',
    extraApproved: 'ಹೆಚ್ಚುವರಿ ಶುಲ್ಕವನ್ನು ಒಪ್ಪಲಾಗಿದೆ. ಮಾರಾಟಗಾರರಿಗೆ ತಿಳಿಸಲಾಗಿದೆ.',
    extraDeclined: 'ಹೆಚ್ಚುವರಿ ಶುಲ್ಕವನ್ನು ನಿರಾಕರಿಸಲಾಗಿದೆ. ಅದಕ್ಕೆ ಏನೂ ಬಾಕಿಯಿಲ್ಲ.',
    extraDecided: 'ಆ ಹೆಚ್ಚುವರಿ ಶುಲ್ಕದ ಬಗ್ಗೆ ಈಗಾಗಲೇ ನಿರ್ಧರಿಸಲಾಗಿದೆ ಅಥವಾ ಅದನ್ನು ಹಿಂಪಡೆಯಲಾಗಿದೆ.',
    extraFailed: 'ಅದನ್ನು ಮಾಡಲಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    // TD-19: ಯಂತ್ರ ಕರಡು.
    vehiclePickup: 'ಪಿಕಪ್ ಟ್ರಕ್',
    vehicleTruck: 'ಟ್ರಕ್',
    vehicleReview: 'ಹೊರಡುವ ಮೊದಲು ವಾಹನವನ್ನು ಪರಿಶೀಲಿಸಲಾಗುತ್ತದೆ: {reasons}.',
    vehicleUnsuitable:
      'ಈಗಿರುವಂತೆ ಯಾವ ವಾಹನವೂ ಇದನ್ನು ಸೈಟ್‌ಗೆ ತರಲಾರದು: {reasons}. ನಮ್ಮ ತಂಡ ನಿಮಗೆ ಕರೆ ಮಾಡಬಹುದು; ನೀವು ಸೈಟ್ ವಿವರಗಳನ್ನು ಅಥವಾ ಆರ್ಡರ್ ಬದಲಿಸಬಹುದು.',
    vehicleReason:
      '{reason, select, load_unknown {ಕೆಲವು ಸರಕುಗಳ ಗಾತ್ರ ತಿಳಿದಿಲ್ಲ} site_not_stated {ಯಾವ ವಾಹನ ಸೈಟ್ ತಲುಪುತ್ತದೆ ಎಂದು ಸೈಟ್ ಹೇಳಿಲ್ಲ} heavy_piece {ಒಂದು ತುಂಡು ಕೈಯಿಂದ ಇಳಿಸಲು ತುಂಬಾ ಭಾರ} long_piece_stairs {ಒಂದು ಉದ್ದದ ತುಂಡು ಮೆಟ್ಟಿಲುಗಳ ಮೇಲೆ ಹೋಗುತ್ತದೆ} no_vehicle_carries {ಯಾವುದೇ ಒಂದು ವಾಹನ ಇದನ್ನೆಲ್ಲಾ ಹೊರಲಾರದು} site_too_small {ಸೈಟ್ ತಲುಪುವ ವಾಹನಕ್ಕಿಂತ ದೊಡ್ಡ ವಾಹನ ಬೇಕು} vehicle_too_small {ವಾಹನ ಇದಕ್ಕೆ ಚಿಕ್ಕದು} other {ವಾಹನ ಸೈಟ್ ತಲುಪುವುದಕ್ಕಿಂತ ದೊಡ್ಡದು}}',
    handoverTitle: 'ಹಸ್ತಾಂತರ',
    handoverLine:
      '{what, select, part {ಒಂದು ಭಾಗ ತಲುಪಿಸಲಾಗಿದೆ} pickup {ಕೌಂಟರ್‌ನಲ್ಲಿ ಪಡೆಯಲಾಗಿದೆ} other {ತಲುಪಿಸಲಾಗಿದೆ}} {when} ರಂದು {who} ಅವರಿಗೆ, {how, select, code {ಕೋಡ್‌ನಿಂದ ಪರಿಶೀಲಿಸಲಾಗಿದೆ} signature {ಸಹಿಯೊಂದಿಗೆ} other {ಫೋಟೋಗಳೊಂದಿಗೆ}}.',
    handoverId: 'ಅವರು {last4} ರಲ್ಲಿ ಕೊನೆಗೊಳ್ಳುವ ದಾಖಲೆಯನ್ನು ತೋರಿಸಿದರು.',
    disputed: 'ನೀವು {date} ರಂದು ಏನೋ ತಪ್ಪಾಗಿದೆ ಎಂದು ಹೇಳಿದಿರಿ. ನಮ್ಮ ತಂಡ ಇದನ್ನು ನೋಡುತ್ತಿದೆ.',
    disputeSummary: 'ಈ ಹಸ್ತಾಂತರದಲ್ಲಿ ಏನಾದರೂ ತಪ್ಪಾಗಿದೆಯೇ?',
    disputeReason: 'ಏನು ತಪ್ಪಾಗಿದೆ',
    disputeSubmit: 'ನಮ್ಮ ತಂಡಕ್ಕೆ ತಿಳಿಸಿ',
    bookingTitle: 'ಅಂಗಡಿಯಿಂದ ನಿಮ್ಮ ಪಿಕಪ್',
    bookingLede:
      'ನೀವು ಯಾವಾಗ ಬರುತ್ತೀರಿ ಮತ್ತು ಯಾರು ಪಡೆಯುತ್ತಾರೆ ಎಂದು ಆರಿಸಿ. ನೀವು ಹೆಸರಿಸಿದ ವ್ಯಕ್ತಿ ಮಾತ್ರ ನಿಮ್ಮ ಪಿಕಪ್ ಕೋಡ್‌ನೊಂದಿಗೆ ಪಡೆಯುತ್ತಾರೆ; ಹೆಸರಿಸಿದ ದಾಖಲೆಯನ್ನು ತನ್ನಿ.',
    bookingNow: '{date} ರಂದು {from} ರಿಂದ {to} ವರೆಗೆ ಬುಕ್ ಆಗಿದೆ. {who} ಪಡೆಯುತ್ತಾರೆ.',
    bookingYou: 'ನೀವು',
    bookingCancelledNow:
      'ನೀವು ಈ ಬುಕಿಂಗ್ ರದ್ದು ಮಾಡಿದ್ದೀರಿ. ಸರಕುಗಳು ಅಂಗಡಿಯಲ್ಲಿ ಕಾಯುತ್ತವೆ; ಸಾಧ್ಯವಾದಾಗ ಮತ್ತೆ ಬುಕ್ ಮಾಡಿ.',
    changesLeft:
      '{n, plural, =0 {ಈ ಬುಕಿಂಗ್ ಅನ್ನು ಮತ್ತೆ ಬದಲಿಸಲಾಗದು.} one {ನೀವು ಇದನ್ನು ಇನ್ನೂ # ಬಾರಿ ಬದಲಿಸಬಹುದು.} other {ನೀವು ಇದನ್ನು ಇನ್ನೂ # ಬಾರಿ ಬದಲಿಸಬಹುದು.}}',
    bookingDate: 'ದಿನ',
    bookingFrom: 'ಇಂದ',
    bookingTo: 'ವರೆಗೆ',
    collectorSelf: 'ನಾನೇ ಪಡೆಯುತ್ತೇನೆ',
    collectorOther: 'ಬೇರೆಯವರು ಪಡೆಯುತ್ತಾರೆ',
    collectorName: 'ಅವರ ಹೆಸರು',
    collectorPhone: 'ಅವರ ಮೊಬೈಲ್ ಸಂಖ್ಯೆ',
    idKind: 'ಅವರು ತರುವ ಗುರುತಿನ ದಾಖಲೆ',
    idNone: 'ಯಾವುದೂ ಇಲ್ಲ',
    idLast4: 'ಅದರ ಕೊನೆಯ ನಾಲ್ಕು ಅಕ್ಷರಗಳು ಅಥವಾ ಅಂಕಿಗಳು',
    idLast4Hint: 'ಕೊನೆಯ ನಾಲ್ಕು ಮಾತ್ರ: ಪೂರ್ಣ ಸಂಖ್ಯೆ ಎಂದಿಗೂ ಬೇಡ.',
    idOption:
      '{kind, select, aadhaar {ಆಧಾರ್} driving_licence {ಚಾಲನಾ ಪರವಾನಗಿ} voter_id {ಮತದಾರರ ಗುರುತಿನ ಚೀಟಿ} pan {ಪ್ಯಾನ್ ಕಾರ್ಡ್} passport {ಪಾಸ್‌ಪೋರ್ಟ್} employee_id {ಉದ್ಯೋಗಿ ಗುರುತಿನ ಚೀಟಿ} other {ಇನ್ನೊಂದು ಫೋಟೋ ಗುರುತಿನ ಚೀಟಿ}}',
    vehicleYours: 'ನಿಮ್ಮ ವಾಹನ',
    vehicleNumber: 'ಅದರ ನೋಂದಣಿ ಸಂಖ್ಯೆ',
    bookingSave: 'ಪಿಕಪ್ ಬುಕ್ ಮಾಡಿ',
    bookingCancel: 'ಬುಕಿಂಗ್ ರದ್ದು ಮಾಡಿ',
    bookedNotice: 'ಪಿಕಪ್ ಬುಕ್ ಆಗಿದೆ. ಬರುವಾಗ ನಿಮ್ಮ ಪಿಕಪ್ ಕೋಡ್ ತನ್ನಿ.',
    unbookedNotice: 'ಬುಕಿಂಗ್ ರದ್ದಾಗಿದೆ. ಸರಕುಗಳು ಅಂಗಡಿಯಲ್ಲಿ ಕಾಯುತ್ತವೆ.',
    disputedNotice: 'ಧನ್ಯವಾದಗಳು. ನಮ್ಮ ತಂಡ ಇದನ್ನು ನೋಡಿ ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತದೆ.',
    bookingChanged: 'ಈ ಮಧ್ಯೆ ಬುಕಿಂಗ್ ಬದಲಾಗಿದೆ. ಅದನ್ನು ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    bookingUsed: 'ಈ ಬುಕಿಂಗ್ ಅನ್ನು ಮತ್ತೆ ಬದಲಿಸಲಾಗದು; ಸಹಾಯವನ್ನು ಸಂಪರ್ಕಿಸಿ.',
    bookingInvalid:
      'ಬುಕಿಂಗ್ ಪರಿಶೀಲಿಸಿ: ಮುಂದಿನ ಎರಡು ವಾರಗಳಲ್ಲಿ ಒಂದು ದಿನ, ಅಂಗಡಿ ತೆರೆದಿರುವ ಸಮಯ, ಮತ್ತು ಪಡೆಯುವವರ ಹೆಸರು ಮತ್ತು ದಾಖಲೆ.',
    disputeClosed: 'ಈ ಹಸ್ತಾಂತರವನ್ನು ಪ್ರಶ್ನಿಸುವ ಸಮಯ ಮುಗಿದಿದೆ; ಸಹಾಯವನ್ನು ಸಂಪರ್ಕಿಸಿ.',
    handoverFailed: 'ಅದನ್ನು ಮಾಡಲಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    shareTitle: 'ಒಂದೇ ವಾಹನವನ್ನು ಹಂಚಿಕೊಳ್ಳಿ',
    shareLede:
      'ಈ ಪೂರೈಕೆದಾರರು ತಮ್ಮ ಸರಕುಗಳನ್ನು ಒಂದೇ ವಾಹನದಲ್ಲಿ ನಿಮ್ಮ ಸೈಟ್‌ಗೆ ಕಳುಹಿಸಲು ಒಪ್ಪಿದ್ದಾರೆ, {date} ರಂದು ಸರದಿಯಂತೆ ಸಂಗ್ರಹಿಸಲಾಗುತ್ತದೆ. ಪ್ರತಿ ಆರ್ಡರ್ ತನ್ನದೇ ಆಗಿರುತ್ತದೆ: ತನ್ನದೇ ಡೆಲಿವರಿ ಪುರಾವೆ, ರಸೀದಿ, ಮರುಪಾವತಿ ಮತ್ತು ಹಿಂತಿರುಗಿಸುವಿಕೆ.',
    shareVehicle: 'ವಾಹನ: {vehicle}.',
    shareStop:
      '{seq}. {seller}: {from}–{to} ನಡುವೆ ಸಂಗ್ರಹ. ಸಾಗಣೆ ವೆಚ್ಚದಲ್ಲಿ ಅದರ ಪಾಲು: GST ಮೊದಲು {share}, ಪ್ರತ್ಯೇಕವಾಗಿ {own} ಬದಲಿಗೆ.',
    shareRule:
      '{rule, select, weight {ಸಾಗಣೆ ವೆಚ್ಚವನ್ನು ಪ್ರತಿ ಪೂರೈಕೆದಾರರ ತೂಕದಂತೆ ಹಂಚಲಾಗುತ್ತದೆ.} volume {ಸಾಗಣೆ ವೆಚ್ಚವನ್ನು ಪ್ರತಿ ಪೂರೈಕೆದಾರರ ಗಾತ್ರದಂತೆ ಹಂಚಲಾಗುತ್ತದೆ.} value {ಸಾಗಣೆ ವೆಚ್ಚವನ್ನು ಪ್ರತಿ ಪೂರೈಕೆದಾರರ ಸರಕುಗಳ ಮೌಲ್ಯದಂತೆ ಹಂಚಲಾಗುತ್ತದೆ.} other {ಸಾಗಣೆ ವೆಚ್ಚವನ್ನು ಸಮವಾಗಿ ಹಂಚಲಾಗುತ್ತದೆ.}}',
    shareTotal: 'ಹಂಚಿದ ವಾಹನದ ಸಾಗಣೆ ವೆಚ್ಚ: GST ಮೊದಲು {trip}, {own} ಬದಲಿಗೆ. ನಿಮ್ಮ ಉಳಿತಾಯ {saving}.',
    shareTick: 'ಇವುಗಳನ್ನು ಒಂದೇ ಹಂಚಿದ ವಾಹನದಲ್ಲಿ ಕಳುಹಿಸಿ',
    shareHint:
      'ನಿಮ್ಮ ಉಳಿದ ಸರಕುಗಳು ಮೊದಲಿನಂತೆ ಬರುತ್ತವೆ. ಒಬ್ಬ ಪೂರೈಕೆದಾರರು ರದ್ದು ಮಾಡಿದರೆ ಅವರ ಪಾಲು ಮಾತ್ರ ಮರುಪಾವತಿಯಾಗುತ್ತದೆ; ಉಳಿದವರು ಇಲ್ಲಿ ತೋರಿಸಿದಷ್ಟೇ ಪಾವತಿಸುತ್ತಾರೆ.',
    shareUpdate: 'ಸಾಗಣೆ ವೆಚ್ಚವನ್ನು ನವೀಕರಿಸಿ',
    shareUnavailable: 'ಈ ಆರ್ಡರ್‌ಗೆ ಒಂದೇ ಹಂಚಿದ ವಾಹನ ಲಭ್ಯವಿಲ್ಲ: {reasons}.',
    shareReason:
      '{reason, select, pickup_out_of_city {ಒಬ್ಬ ಪೂರೈಕೆದಾರರು ಬೇರೆ ನಗರದಿಂದ ಕಳುಹಿಸುತ್ತಾರೆ} too_few_suppliers {ಇದರ ಎರಡಕ್ಕಿಂತ ಕಡಿಮೆ ಪೂರೈಕೆದಾರರು ವಾಹನ ಹಂಚಿಕೊಳ್ಳುತ್ತಾರೆ} too_many_stops {ಒಂದು ವಾಹನ ಸಂಗ್ರಹಿಸುವುದಕ್ಕಿಂತ ಹೆಚ್ಚು ಪೂರೈಕೆದಾರರಿದ್ದಾರೆ} load_unknown {ಕೆಲವು ಸರಕುಗಳ ಗಾತ್ರ ತಿಳಿದಿಲ್ಲ} over_capacity {ಇದು ಒಂದು ವಾಹನ ಹೊರುವುದಕ್ಕಿಂತ ಹೆಚ್ಚು} site_too_small {ಸೈಟ್ ತಲುಪುವ ವಾಹನಕ್ಕಿಂತ ದೊಡ್ಡ ವಾಹನ ಬೇಕು} timing {ಸರಕುಗಳು ಹತ್ತಿರದ ದಿನಗಳಲ್ಲಿ ಸಿದ್ಧವಾಗುವುದಿಲ್ಲ} windows {ಎಲ್ಲಾ ಸಂಗ್ರಹಗಳು ಒಂದೇ ದಿನದಲ್ಲಿ ಹೊಂದುವುದಿಲ್ಲ} not_serviceable {ನಮ್ಮ ಸಾಗಣೆದಾರರು ಈ ಪ್ರಯಾಣವನ್ನು ಮಾಡುವುದಿಲ್ಲ} no_saving {ಹಂಚಿಕೊಳ್ಳುವುದರಿಂದ ಸಾಕಷ್ಟು ಉಳಿತಾಯವಿಲ್ಲ} other {ಒಬ್ಬ ಪೂರೈಕೆದಾರರು ಪ್ರತ್ಯೇಕಕ್ಕಿಂತ ಹೆಚ್ಚು ಪಾವತಿಸಬೇಕಾಗುತ್ತದೆ}}',
    tripTitle: 'ಹಂಚಿದ ವಾಹನ',
    tripLede:
      'ಒಂದು ವಾಹನ {date} ರಂದು {count} ಪೂರೈಕೆದಾರರಿಂದ ಸಂಗ್ರಹಿಸುತ್ತದೆ. ಸಾಗಣೆ ವೆಚ್ಚ: GST ಮೊದಲು {trip}, ನೀವು ಒಪ್ಪಿದಂತೆ ಹಂಚಲಾಗಿದೆ. {status}',
    tripStatus:
      '{status, select, planned {ಯೋಜಿಸಲಾಗಿದೆ.} under_way {ದಾರಿಯಲ್ಲಿದೆ.} done {ತಲುಪಿಸಲಾಗಿದೆ.} other {ರದ್ದು.}}',
    tripStop: '{seq}. {seller}, {from}–{to}: ಪಾಲು GST ಮೊದಲು {share}. {status}',
    stopStatus:
      '{status, select, awaiting_acceptance {ಪೂರೈಕೆದಾರರ ಒಪ್ಪಿಗೆಗೆ ಕಾಯುತ್ತಿದೆ.} booked {ಹಂಚಿದ ವಾಹನದಲ್ಲಿ ಬುಕ್ ಆಗಿದೆ.} off_trip {ಬೇರೆ ದಿನ ಬರುತ್ತದೆ, ಅದೇ ಪಾಲಿನಲ್ಲಿ.} collected {ಸಂಗ್ರಹಿಸಲಾಗಿದೆ.} delivered {ತಲುಪಿಸಲಾಗಿದೆ.} other {ರದ್ದು: ಅದರ ಪಾಲು ಅದರ ಆರ್ಡರ್ ಜೊತೆ ಮರುಪಾವತಿಯಾಗುತ್ತದೆ.}}',
  },
});
