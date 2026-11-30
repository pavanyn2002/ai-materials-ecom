// Booking a quick job in three steps (components/account/booking-steps): the rail, the price, the
// site and the time.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const projectsBookingSteps = defineCatalogue('projectsBookingSteps', {
  en: {
    railPrice: 'Price',
    railSite: 'Site',
    railTime: 'Time and pay',
    railLabel: 'Booking steps',
    priceMeasured:
      '<figure>{price}</figure> for {amount} in {city}, GST included · takes {duration}',
    priceFixed: '<figure>{price}</figure> in {city}, GST included · takes {duration}',
    howMuch: 'How much ({unit})',
    priceHeld: 'The price is held for you for 15 days.',
    feeShownBeforePay:
      'A platform fee, where one applies, is added and shown line by line before you pay.',
    holdPrice: 'Hold this price',
    summaryQuantity: '<b>{name}</b> · {amount} · {total} with GST · price held until {date}',
    summary: '<b>{name}</b> · {total} with GST · price held until {date}',
    siteTitle: 'Where is the job?',
    yourAddresses: 'Your addresses',
    newAddressBelow: 'A new address (below)',
    orNewAddress: 'Or a new address',
    theAddress: 'The address',
    address: 'Address',
    city: 'City',
    state: 'State',
    pincode: 'PIN code',
    contactName: 'Name of the person at the site',
    useSite: 'Use this site',
    note: 'A note for the professional (optional)',
    notePlaceholder: 'Gate code, parking, which room',
    noTimesTitle: 'No free times in the next two weeks',
    noTimes:
      'No professional who serves this PIN code is free yet. <link>Ask us to call</link> and we will find one, or try another address.',
    timeTitle: 'Choose a time',
    takesAbout: 'The job takes about {duration}. Times are in IST.',
    payNote:
      'You pay {total} now into a hold, as shown line by line above. It goes to the professional only when you approve the work; cancelling more than 4 hours before is free.',
    payNoteHeld:
      'You pay now into a hold. It goes to the professional only when you approve the work; cancelling more than 4 hours before is free.',
    bookAndPay: 'Book and pay',
  },
  hi: {
    railPrice: 'कीमत',
    railSite: 'साइट',
    railTime: 'समय और भुगतान',
    railLabel: 'बुकिंग के चरण',
    priceMeasured:
      '<figure>{price}</figure> {city} में {amount} के लिए, GST सहित · समय लगेगा {duration}',
    priceFixed: '<figure>{price}</figure> {city} में, GST सहित · समय लगेगा {duration}',
    howMuch: 'कितना ({unit})',
    priceHeld: 'यह कीमत आपके लिए 15 दिन तक रोकी जाती है।',
    feeShownBeforePay:
      'जहाँ प्लेटफ़ॉर्म शुल्क लागू हो, वह जोड़ा जाता है और भुगतान से पहले हर पंक्ति में अलग दिखाया जाता है।',
    holdPrice: 'यह कीमत रोकें',
    summaryQuantity: '<b>{name}</b> · {amount} · GST सहित {total} · कीमत {date} तक रुकी है',
    summary: '<b>{name}</b> · GST सहित {total} · कीमत {date} तक रुकी है',
    siteTitle: 'काम कहाँ है?',
    yourAddresses: 'आपके पते',
    newAddressBelow: 'नया पता (नीचे)',
    orNewAddress: 'या नया पता',
    theAddress: 'पता',
    address: 'पता',
    city: 'शहर',
    state: 'राज्य',
    pincode: 'PIN कोड',
    contactName: 'साइट पर मौजूद व्यक्ति का नाम',
    useSite: 'यह साइट चुनें',
    note: 'प्रोफ़ेशनल के लिए नोट (वैकल्पिक)',
    notePlaceholder: 'गेट कोड, पार्किंग, कौन-सा कमरा',
    noTimesTitle: 'अगले दो हफ़्तों में कोई समय खाली नहीं',
    noTimes:
      'इस PIN कोड पर सेवा देने वाला कोई प्रोफ़ेशनल अभी खाली नहीं है। <link>हमें कॉल करने को कहें</link> और हम किसी को ढूँढ देंगे, या कोई दूसरा पता आज़माएँ।',
    timeTitle: 'समय चुनें',
    takesAbout: 'काम में लगभग {duration} लगते हैं। समय IST में हैं।',
    payNote:
      'आप {total} अभी एक होल्ड में चुकाते हैं, जैसा ऊपर हर पंक्ति में दिखाया गया है। यह पैसा प्रोफ़ेशनल को तभी मिलता है जब आप काम को मंज़ूरी देते हैं; 4 घंटे से ज़्यादा पहले रद्द करना मुफ़्त है।',
    payNoteHeld:
      'आप अभी एक होल्ड में चुकाते हैं। यह पैसा प्रोफ़ेशनल को तभी मिलता है जब आप काम को मंज़ूरी देते हैं; 4 घंटे से ज़्यादा पहले रद्द करना मुफ़्त है।',
    bookAndPay: 'बुक करें और भुगतान करें',
  },
  kn: {
    railPrice: 'ಬೆಲೆ',
    railSite: 'ಸೈಟ್',
    railTime: 'ಸಮಯ ಮತ್ತು ಪಾವತಿ',
    railLabel: 'ಬುಕಿಂಗ್ ಹಂತಗಳು',
    priceMeasured:
      '<figure>{price}</figure> {city} ನಲ್ಲಿ {amount} ಗೆ, GST ಸೇರಿ · {duration} ಬೇಕಾಗುತ್ತದೆ',
    priceFixed: '<figure>{price}</figure> {city} ನಲ್ಲಿ, GST ಸೇರಿ · {duration} ಬೇಕಾಗುತ್ತದೆ',
    howMuch: 'ಎಷ್ಟು ({unit})',
    priceHeld: 'ಈ ಬೆಲೆಯನ್ನು ನಿಮಗಾಗಿ 15 ದಿನಗಳವರೆಗೆ ಹಿಡಿದಿಡಲಾಗುತ್ತದೆ.',
    feeShownBeforePay:
      'ಅನ್ವಯಿಸುವಲ್ಲಿ ಪ್ಲಾಟ್‌ಫಾರ್ಮ್ ಶುಲ್ಕವನ್ನು ಸೇರಿಸಲಾಗುತ್ತದೆ ಮತ್ತು ಪಾವತಿಸುವ ಮೊದಲು ಪ್ರತಿ ಸಾಲಿನಲ್ಲಿ ಪ್ರತ್ಯೇಕವಾಗಿ ತೋರಿಸಲಾಗುತ್ತದೆ.',
    holdPrice: 'ಈ ಬೆಲೆಯನ್ನು ಹಿಡಿದಿಡಿ',
    summaryQuantity:
      '<b>{name}</b> · {amount} · GST ಸಹಿತ {total} · ಬೆಲೆ {date} ವರೆಗೆ ಹಿಡಿದಿಡಲಾಗಿದೆ',
    summary: '<b>{name}</b> · GST ಸಹಿತ {total} · ಬೆಲೆ {date} ವರೆಗೆ ಹಿಡಿದಿಡಲಾಗಿದೆ',
    siteTitle: 'ಕೆಲಸ ಎಲ್ಲಿದೆ?',
    yourAddresses: 'ನಿಮ್ಮ ವಿಳಾಸಗಳು',
    newAddressBelow: 'ಹೊಸ ವಿಳಾಸ (ಕೆಳಗೆ)',
    orNewAddress: 'ಅಥವಾ ಹೊಸ ವಿಳಾಸ',
    theAddress: 'ವಿಳಾಸ',
    address: 'ವಿಳಾಸ',
    city: 'ನಗರ',
    state: 'ರಾಜ್ಯ',
    pincode: 'PIN ಕೋಡ್',
    contactName: 'ಸೈಟ್‌ನಲ್ಲಿರುವ ವ್ಯಕ್ತಿಯ ಹೆಸರು',
    useSite: 'ಈ ಸೈಟ್ ಬಳಸಿ',
    note: 'ವೃತ್ತಿಪರರಿಗೆ ಒಂದು ಟಿಪ್ಪಣಿ (ಐಚ್ಛಿಕ)',
    notePlaceholder: 'ಗೇಟ್ ಕೋಡ್, ಪಾರ್ಕಿಂಗ್, ಯಾವ ಕೊಠಡಿ',
    noTimesTitle: 'ಮುಂದಿನ ಎರಡು ವಾರಗಳಲ್ಲಿ ಯಾವುದೇ ಸಮಯ ಖಾಲಿ ಇಲ್ಲ',
    noTimes:
      'ಈ PIN ಕೋಡ್‌ಗೆ ಸೇವೆ ನೀಡುವ ಯಾವ ವೃತ್ತಿಪರರೂ ಇನ್ನೂ ಲಭ್ಯವಿಲ್ಲ. <link>ನಮಗೆ ಕರೆ ಮಾಡಲು ಹೇಳಿ</link> ಮತ್ತು ನಾವು ಒಬ್ಬರನ್ನು ಹುಡುಕುತ್ತೇವೆ, ಅಥವಾ ಬೇರೆ ವಿಳಾಸವನ್ನು ಪ್ರಯತ್ನಿಸಿ.',
    timeTitle: 'ಸಮಯವನ್ನು ಆರಿಸಿ',
    takesAbout: 'ಕೆಲಸಕ್ಕೆ ಸುಮಾರು {duration} ಬೇಕಾಗುತ್ತದೆ. ಸಮಯಗಳು IST ಯಲ್ಲಿವೆ.',
    payNote:
      'ನೀವು ಈಗಲೇ {total} ಅನ್ನು ತಡೆಹಿಡಿಯುವಿಕೆಗೆ ಪಾವತಿಸುತ್ತೀರಿ, ಮೇಲೆ ಪ್ರತಿ ಸಾಲಿನಲ್ಲಿ ತೋರಿಸಿದಂತೆ. ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ ಇದು ವೃತ್ತಿಪರರಿಗೆ ಹೋಗುತ್ತದೆ; 4 ಗಂಟೆಗಳಿಗಿಂತ ಮುಂಚೆ ರದ್ದುಮಾಡುವುದು ಉಚಿತ.',
    payNoteHeld:
      'ನೀವು ಈಗಲೇ ತಡೆಹಿಡಿಯುವಿಕೆಗೆ ಪಾವತಿಸುತ್ತೀರಿ. ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ ಇದು ವೃತ್ತಿಪರರಿಗೆ ಹೋಗುತ್ತದೆ; 4 ಗಂಟೆಗಳಿಗಿಂತ ಮುಂಚೆ ರದ್ದುಮಾಡುವುದು ಉಚಿತ.',
    bookAndPay: 'ಬುಕ್ ಮಾಡಿ ಮತ್ತು ಪಾವತಿಸಿ',
  },
});
