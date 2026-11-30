// The cart's lines and deliveries in words (lib/storefront/cart-view.ts): each line's problem, how
// a seller's goods reach the site.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopCartView = defineCatalogue('libShopCartView', {
  en: {
    offer_withdrawn: 'The seller has stopped selling this. Remove it or choose it again.',
    location_closed: 'The seller no longer ships this from where it was. Remove it.',
    seller_ineligible: 'This seller cannot take orders now. Remove it.',
    variant_unavailable: 'This size or finish is no longer on sale. Remove it.',
    below_minimum: 'Below the seller’s smallest order. Raise the quantity.',
    above_maximum: 'Above what the seller takes in one order. Lower the quantity.',
    out_of_stock: 'The seller does not have that many. Lower the quantity.',
    tax_rate_missing: 'This cannot be sold online yet. Remove it, or call us to order.',
    pickup_contact_missing: 'The seller cannot hand this to the carrier yet. Remove it.',
    not_serviceable: 'We cannot deliver this to that address yet. Remove it or choose another.',
    sample_unavailable: 'The seller has no samples of this now. Remove it from your sample box.',
    brand_restricted:
      'The brand sells this only to its authorised dealers, from its authorised distributors, in their states. Remove it.',
    pickup:
      'You collect it from the seller’s store, with a code we send you when it is ready. No delivery charge.',
    notServiceable: 'We cannot deliver this seller’s goods to that address yet.',
    samplesBy: 'Samples, delivered free by {date}.',
    samples: 'Samples, delivered free.',
    bySeller: 'Delivered by the seller, delivery included; they give the date when they accept.',
    arrivesBy: 'Arrives by {date}.',
    dateAtAccept: 'The delivery date is confirmed when the seller accepts.',
    withVehicle:
      '{when} Our carrier brings it in {vehicle, select, two_wheeler {a two-wheeler} three_wheeler {a three-wheeler} pickup_truck {a pickup truck} truck {a truck} other {a mini truck}}.',
  },
  hi: {
    offer_withdrawn: 'विक्रेता ने इसे बेचना बंद कर दिया है। इसे हटाएँ या फिर से चुनें।',
    location_closed: 'विक्रेता अब इसे पहले वाली जगह से नहीं भेजता। इसे हटाएँ।',
    seller_ineligible: 'यह विक्रेता अभी ऑर्डर नहीं ले सकता। इसे हटाएँ।',
    variant_unavailable: 'यह साइज़ या फ़िनिश अब बिक्री पर नहीं है। इसे हटाएँ।',
    below_minimum: 'विक्रेता के सबसे छोटे ऑर्डर से कम है। मात्रा बढ़ाएँ।',
    above_maximum: 'विक्रेता एक ऑर्डर में जितना लेता है उससे ज़्यादा है। मात्रा घटाएँ।',
    out_of_stock: 'विक्रेता के पास इतने नहीं हैं। मात्रा घटाएँ।',
    tax_rate_missing: 'यह अभी ऑनलाइन नहीं बिक सकता। इसे हटाएँ, या ऑर्डर के लिए हमें कॉल करें।',
    pickup_contact_missing: 'विक्रेता अभी इसे कैरियर को नहीं सौंप सकता। इसे हटाएँ।',
    not_serviceable: 'हम अभी इसे उस पते पर नहीं पहुँचा सकते। इसे हटाएँ या दूसरा पता चुनें।',
    sample_unavailable: 'विक्रेता के पास अभी इसके सैंपल नहीं हैं। इसे अपने सैंपल बॉक्स से हटाएँ।',
    brand_restricted:
      'ब्रांड इसे सिर्फ़ अपने अधिकृत डीलरों को, अपने अधिकृत वितरकों से, उनके राज्यों में बेचता है। इसे हटाएँ।',
    pickup:
      'आप इसे विक्रेता की दुकान से लेते हैं, उस कोड के साथ जो तैयार होने पर हम आपको भेजते हैं। कोई डिलीवरी शुल्क नहीं।',
    notServiceable: 'हम अभी इस विक्रेता का सामान उस पते पर नहीं पहुँचा सकते।',
    samplesBy: 'सैंपल, {date} तक मुफ़्त डिलीवरी।',
    samples: 'सैंपल, मुफ़्त डिलीवरी।',
    bySeller: 'विक्रेता डिलीवर करता है, डिलीवरी शामिल; ऑर्डर स्वीकार करने पर वह तारीख बताता है।',
    arrivesBy: '{date} तक पहुँचेगा।',
    dateAtAccept: 'विक्रेता के स्वीकार करने पर डिलीवरी की तारीख पक्की होती है।',
    withVehicle:
      '{when} हमारा कैरियर इसे {vehicle, select, two_wheeler {दोपहिया वाहन} three_wheeler {तिपहिया वाहन} pickup_truck {पिकअप ट्रक} truck {ट्रक} other {मिनी ट्रक}} में लाता है।',
  },
  kn: {
    offer_withdrawn:
      'ಮಾರಾಟಗಾರರು ಇದನ್ನು ಮಾರುವುದನ್ನು ನಿಲ್ಲಿಸಿದ್ದಾರೆ. ಇದನ್ನು ತೆಗೆದುಹಾಕಿ ಅಥವಾ ಮತ್ತೆ ಆರಿಸಿ.',
    location_closed: 'ಮಾರಾಟಗಾರರು ಇದನ್ನು ಹಿಂದಿನ ಸ್ಥಳದಿಂದ ಇನ್ನು ಕಳುಹಿಸುವುದಿಲ್ಲ. ಇದನ್ನು ತೆಗೆದುಹಾಕಿ.',
    seller_ineligible: 'ಈ ಮಾರಾಟಗಾರರು ಈಗ ಆರ್ಡರ್ ತೆಗೆದುಕೊಳ್ಳಲು ಸಾಧ್ಯವಿಲ್ಲ. ಇದನ್ನು ತೆಗೆದುಹಾಕಿ.',
    variant_unavailable: 'ಈ ಗಾತ್ರ ಅಥವಾ ಫಿನಿಶ್ ಇನ್ನು ಮಾರಾಟಕ್ಕಿಲ್ಲ. ಇದನ್ನು ತೆಗೆದುಹಾಕಿ.',
    below_minimum: 'ಮಾರಾಟಗಾರರ ಕನಿಷ್ಠ ಆರ್ಡರ್‌ಗಿಂತ ಕಡಿಮೆ. ಪ್ರಮಾಣವನ್ನು ಹೆಚ್ಚಿಸಿ.',
    above_maximum:
      'ಮಾರಾಟಗಾರರು ಒಂದು ಆರ್ಡರ್‌ನಲ್ಲಿ ತೆಗೆದುಕೊಳ್ಳುವುದಕ್ಕಿಂತ ಹೆಚ್ಚು. ಪ್ರಮಾಣವನ್ನು ಕಡಿಮೆ ಮಾಡಿ.',
    out_of_stock: 'ಮಾರಾಟಗಾರರ ಬಳಿ ಅಷ್ಟು ಇಲ್ಲ. ಪ್ರಮಾಣವನ್ನು ಕಡಿಮೆ ಮಾಡಿ.',
    tax_rate_missing:
      'ಇದನ್ನು ಇನ್ನೂ ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಮಾರಲು ಸಾಧ್ಯವಿಲ್ಲ. ಇದನ್ನು ತೆಗೆದುಹಾಕಿ, ಅಥವಾ ಆರ್ಡರ್ ಮಾಡಲು ನಮಗೆ ಕರೆ ಮಾಡಿ.',
    pickup_contact_missing:
      'ಮಾರಾಟಗಾರರು ಇದನ್ನು ಇನ್ನೂ ಕ್ಯಾರಿಯರ್‌ಗೆ ಒಪ್ಪಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ. ಇದನ್ನು ತೆಗೆದುಹಾಕಿ.',
    not_serviceable:
      'ನಾವು ಇದನ್ನು ಇನ್ನೂ ಆ ವಿಳಾಸಕ್ಕೆ ತಲುಪಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ. ಇದನ್ನು ತೆಗೆದುಹಾಕಿ ಅಥವಾ ಬೇರೆ ವಿಳಾಸ ಆರಿಸಿ.',
    sample_unavailable:
      'ಮಾರಾಟಗಾರರ ಬಳಿ ಈಗ ಇದರ ಮಾದರಿಗಳಿಲ್ಲ. ನಿಮ್ಮ ಮಾದರಿ ಪೆಟ್ಟಿಗೆಯಿಂದ ಇದನ್ನು ತೆಗೆದುಹಾಕಿ.',
    brand_restricted:
      'ಬ್ರ್ಯಾಂಡ್ ಇದನ್ನು ತನ್ನ ಅಧಿಕೃತ ವಿತರಕರಿಂದ, ತನ್ನ ಅಧಿಕೃತ ಡೀಲರ್‌ಗಳಿಗೆ ಮಾತ್ರ, ಅವರ ರಾಜ್ಯಗಳಲ್ಲಿ ಮಾರುತ್ತದೆ. ಇದನ್ನು ತೆಗೆದುಹಾಕಿ.',
    pickup:
      'ನೀವು ಇದನ್ನು ಮಾರಾಟಗಾರರ ಅಂಗಡಿಯಿಂದ ಪಡೆಯುತ್ತೀರಿ, ಸಿದ್ಧವಾದಾಗ ನಾವು ಕಳುಹಿಸುವ ಕೋಡ್‌ನೊಂದಿಗೆ. ಡೆಲಿವರಿ ಶುಲ್ಕವಿಲ್ಲ.',
    notServiceable: 'ನಾವು ಈ ಮಾರಾಟಗಾರರ ಸಾಮಗ್ರಿಗಳನ್ನು ಇನ್ನೂ ಆ ವಿಳಾಸಕ್ಕೆ ತಲುಪಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ.',
    samplesBy: 'ಮಾದರಿಗಳು, {date} ರೊಳಗೆ ಉಚಿತವಾಗಿ ತಲುಪಿಸಲಾಗುತ್ತದೆ.',
    samples: 'ಮಾದರಿಗಳು, ಉಚಿತವಾಗಿ ತಲುಪಿಸಲಾಗುತ್ತದೆ.',
    bySeller: 'ಮಾರಾಟಗಾರರೇ ತಲುಪಿಸುತ್ತಾರೆ, ಡೆಲಿವರಿ ಸೇರಿದೆ; ಒಪ್ಪಿಕೊಂಡಾಗ ಅವರು ದಿನಾಂಕ ತಿಳಿಸುತ್ತಾರೆ.',
    arrivesBy: '{date} ರೊಳಗೆ ತಲುಪುತ್ತದೆ.',
    dateAtAccept: 'ಮಾರಾಟಗಾರರು ಒಪ್ಪಿಕೊಂಡಾಗ ಡೆಲಿವರಿ ದಿನಾಂಕ ಖಚಿತವಾಗುತ್ತದೆ.',
    withVehicle:
      '{when} ನಮ್ಮ ಕ್ಯಾರಿಯರ್ ಇದನ್ನು {vehicle, select, two_wheeler {ದ್ವಿಚಕ್ರ ವಾಹನದಲ್ಲಿ} three_wheeler {ತ್ರಿಚಕ್ರ ವಾಹನದಲ್ಲಿ} pickup_truck {ಪಿಕಪ್ ಟ್ರಕ್‌ನಲ್ಲಿ} truck {ಟ್ರಕ್‌ನಲ್ಲಿ} other {ಮಿನಿ ಟ್ರಕ್‌ನಲ್ಲಿ}} ತರುತ್ತದೆ.',
  },
});
