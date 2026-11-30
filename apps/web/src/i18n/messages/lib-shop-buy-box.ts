// The product page's offers in words (lib/storefront/buy-box.ts): prices, limits, delivery days and
// how far the seller's stock count can be trusted (offers.md §3.1, TD-08b).
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopBuyBox = defineCatalogue('libShopBuyBox', {
  en: {
    authorised: 'Authorised {role, select, distributor {distributor} other {dealer}} of {brand}',
    unitPrice: '{price} a {unit}',
    delivered: '{price} per {unit} delivered to {pincode}',
    gstRate: '{rate}% GST',
    belowMrp: '{amount} below MRP',
    belowPrior: '{amount} below it',
    soldAtLeast: 'Sold at least {min} an order',
    soldAtMost: 'Sold at most {max} an order',
    soldBetween: 'Sold at least {min}, at most {max} an order',
    deliveredSameDay: 'Delivered the same day',
    deliveredInDays:
      '{days, plural, =1 {Delivered in about a day} other {Delivered in about # days}}',
    stockConfirmed: 'Stock counted by the seller on {date}',
    stockStale: 'Stock last counted on {date}; the seller confirms it when accepting your order',
    stockNotCounted: 'Stock not counted online; the seller confirms it when accepting your order',
  },
  hi: {
    authorised: '{brand} के अधिकृत {role, select, distributor {वितरक} other {डीलर}}',
    unitPrice: '{price} प्रति {unit}',
    delivered: '{pincode} तक पहुँचाकर {price} प्रति {unit}',
    gstRate: '{rate}% GST',
    belowMrp: 'MRP से {amount} कम',
    belowPrior: 'उससे {amount} कम',
    soldAtLeast: 'एक ऑर्डर में कम से कम {min} बिकता है',
    soldAtMost: 'एक ऑर्डर में ज़्यादा से ज़्यादा {max} बिकता है',
    soldBetween: 'एक ऑर्डर में कम से कम {min}, ज़्यादा से ज़्यादा {max} बिकता है',
    deliveredSameDay: 'उसी दिन डिलीवरी',
    deliveredInDays:
      '{days, plural, =1 {लगभग एक दिन में डिलीवरी} other {लगभग # दिनों में डिलीवरी}}',
    stockConfirmed: 'विक्रेता ने {date} को स्टॉक गिना',
    stockStale:
      'स्टॉक आख़िरी बार {date} को गिना गया; आपका ऑर्डर स्वीकार करते समय विक्रेता इसकी पुष्टि करता है',
    stockNotCounted:
      'स्टॉक ऑनलाइन नहीं गिना गया; आपका ऑर्डर स्वीकार करते समय विक्रेता इसकी पुष्टि करता है',
  },
  kn: {
    authorised: '{brand} ನ ಅಧಿಕೃತ {role, select, distributor {ವಿತರಕರು} other {ಡೀಲರ್}}',
    unitPrice: 'ಒಂದು {unit} ಗೆ {price}',
    delivered: '{pincode} ಗೆ ತಲುಪಿಸಿ ಒಂದು {unit} ಗೆ {price}',
    gstRate: '{rate}% GST',
    belowMrp: 'MRP ಗಿಂತ {amount} ಕಡಿಮೆ',
    belowPrior: 'ಅದಕ್ಕಿಂತ {amount} ಕಡಿಮೆ',
    soldAtLeast: 'ಒಂದು ಆರ್ಡರ್‌ಗೆ ಕನಿಷ್ಠ {min} ಮಾರಾಟ',
    soldAtMost: 'ಒಂದು ಆರ್ಡರ್‌ಗೆ ಗರಿಷ್ಠ {max} ಮಾರಾಟ',
    soldBetween: 'ಒಂದು ಆರ್ಡರ್‌ಗೆ ಕನಿಷ್ಠ {min}, ಗರಿಷ್ಠ {max} ಮಾರಾಟ',
    deliveredSameDay: 'ಅದೇ ದಿನ ತಲುಪಿಸಲಾಗುತ್ತದೆ',
    deliveredInDays:
      '{days, plural, =1 {ಸುಮಾರು ಒಂದು ದಿನದಲ್ಲಿ ತಲುಪಿಸಲಾಗುತ್ತದೆ} other {ಸುಮಾರು # ದಿನಗಳಲ್ಲಿ ತಲುಪಿಸಲಾಗುತ್ತದೆ}}',
    stockConfirmed: 'ಮಾರಾಟಗಾರರು {date} ರಂದು ಸ್ಟಾಕ್ ಎಣಿಸಿದ್ದಾರೆ',
    stockStale:
      'ಸ್ಟಾಕ್ ಕೊನೆಯದಾಗಿ {date} ರಂದು ಎಣಿಸಲಾಗಿದೆ; ನಿಮ್ಮ ಆರ್ಡರ್ ಸ್ವೀಕರಿಸುವಾಗ ಮಾರಾಟಗಾರರು ಅದನ್ನು ಖಚಿತಪಡಿಸುತ್ತಾರೆ',
    stockNotCounted:
      'ಸ್ಟಾಕ್ ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಎಣಿಸಲಾಗಿಲ್ಲ; ನಿಮ್ಮ ಆರ್ಡರ್ ಸ್ವೀಕರಿಸುವಾಗ ಮಾರಾಟಗಾರರು ಅದನ್ನು ಖಚಿತಪಡಿಸುತ್ತಾರೆ',
  },
});
