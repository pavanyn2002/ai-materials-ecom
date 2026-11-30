// A dealer's upstream catalogue: ordering a brand's goods from its authorised distributors.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const tradeSupply = defineCatalogue('tradeSupply', {
  en: {
    metaTitle: 'Order from distributors',
    eyebrow: 'Your account',
    title: 'Order from distributors',
    lede: 'When a brand authorises your business as its dealer, you order its goods here from the distributors it authorised where you are, at your tier’s price. The invoice is in your business’s name, with its GSTIN.',
    failed: 'That did not work; try again.',
    business: 'Business',
    show: 'Show',
    noBusiness:
      'You have no business with us yet. Open a <link>trade account</link> first; a brand then authorises it by its GSTIN.',
    unavailable: 'The catalogue is unavailable for a moment; refresh to try again.',
    noBrand:
      'No brand has authorised {business} as a dealer yet. A brand does that from its Seller Hub with your GSTIN.',
    authorised: 'Authorised dealer · {tier} · {from}',
    noDistributor: 'no distributor is authorised where you are yet',
    fromDistributors: 'from {names}',
    nothingOnSale: 'Nothing of {brand}’s is on sale from them now.',
    itemFrom: '{sku} · from {distributor}, {city}',
    restricted: 'For authorised dealers only',
    quantityOf: 'Quantity of {title}',
    order: 'Order {title}',
  },
  hi: {
    metaTitle: 'वितरकों से ऑर्डर करें',
    eyebrow: 'आपका खाता',
    title: 'वितरकों से ऑर्डर करें',
    lede: 'जब कोई ब्रांड आपके व्यवसाय को अपना डीलर बनाता है, तो आप उसका सामान यहाँ उन वितरकों से ऑर्डर करते हैं जिन्हें उसने आपके इलाके में अधिकृत किया है, आपके टियर की कीमत पर। इनवॉइस आपके व्यवसाय के नाम पर, उसके GSTIN के साथ होता है।',
    failed: 'यह नहीं हो पाया; फिर से कोशिश करें।',
    business: 'व्यवसाय',
    show: 'दिखाएँ',
    noBusiness:
      'हमारे साथ अभी आपका कोई व्यवसाय नहीं है। पहले एक <link>ट्रेड खाता</link> खोलें; फिर कोई ब्रांड उसके GSTIN से उसे अधिकृत करता है।',
    unavailable: 'कैटलॉग अभी उपलब्ध नहीं है; फिर से कोशिश करने के लिए रिफ़्रेश करें।',
    noBrand:
      'अभी तक किसी ब्रांड ने {business} को डीलर के रूप में अधिकृत नहीं किया है। ब्रांड यह अपने Seller Hub से आपके GSTIN के साथ करता है।',
    authorised: 'अधिकृत डीलर · {tier} · {from}',
    noDistributor: 'आपके इलाके में अभी कोई वितरक अधिकृत नहीं है',
    fromDistributors: '{names} से',
    nothingOnSale: '{brand} का कुछ भी अभी उनसे बिक्री पर नहीं है।',
    itemFrom: '{sku} · {distributor}, {city} से',
    restricted: 'केवल अधिकृत डीलरों के लिए',
    quantityOf: '{title} की मात्रा',
    order: '{title} ऑर्डर करें',
  },
  kn: {
    metaTitle: 'ವಿತರಕರಿಂದ ಆರ್ಡರ್ ಮಾಡಿ',
    eyebrow: 'ನಿಮ್ಮ ಖಾತೆ',
    title: 'ವಿತರಕರಿಂದ ಆರ್ಡರ್ ಮಾಡಿ',
    lede: 'ಒಂದು ಬ್ರ್ಯಾಂಡ್ ನಿಮ್ಮ ವ್ಯವಹಾರವನ್ನು ತನ್ನ ಡೀಲರ್ ಆಗಿ ಅಧಿಕೃತಗೊಳಿಸಿದಾಗ, ನೀವು ಅದರ ಸರಕುಗಳನ್ನು ಇಲ್ಲಿ ನಿಮ್ಮ ಪ್ರದೇಶದಲ್ಲಿ ಅದು ಅಧಿಕೃತಗೊಳಿಸಿದ ವಿತರಕರಿಂದ, ನಿಮ್ಮ ಟೈರ್‌ನ ಬೆಲೆಯಲ್ಲಿ ಆರ್ಡರ್ ಮಾಡುತ್ತೀರಿ. ಇನ್‌ವಾಯ್ಸ್ ನಿಮ್ಮ ವ್ಯವಹಾರದ ಹೆಸರಿನಲ್ಲಿ, ಅದರ GSTIN ಜೊತೆಗೆ ಇರುತ್ತದೆ.',
    failed: 'ಅದು ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    business: 'ವ್ಯವಹಾರ',
    show: 'ತೋರಿಸಿ',
    noBusiness:
      'ನಮ್ಮಲ್ಲಿ ನಿಮಗೆ ಇನ್ನೂ ಯಾವುದೇ ವ್ಯವಹಾರವಿಲ್ಲ. ಮೊದಲು ಒಂದು <link>ಟ್ರೇಡ್ ಖಾತೆ</link> ತೆರೆಯಿರಿ; ನಂತರ ಬ್ರ್ಯಾಂಡ್ ಅದರ GSTIN ಮೂಲಕ ಅದನ್ನು ಅಧಿಕೃತಗೊಳಿಸುತ್ತದೆ.',
    unavailable: 'ಕ್ಯಾಟಲಾಗ್ ಸ್ವಲ್ಪ ಸಮಯ ಲಭ್ಯವಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಲು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    noBrand:
      'ಇನ್ನೂ ಯಾವುದೇ ಬ್ರ್ಯಾಂಡ್ {business} ಅನ್ನು ಡೀಲರ್ ಆಗಿ ಅಧಿಕೃತಗೊಳಿಸಿಲ್ಲ. ಬ್ರ್ಯಾಂಡ್ ಇದನ್ನು ತನ್ನ Seller Hub ನಿಂದ ನಿಮ್ಮ GSTIN ಜೊತೆಗೆ ಮಾಡುತ್ತದೆ.',
    authorised: 'ಅಧಿಕೃತ ಡೀಲರ್ · {tier} · {from}',
    noDistributor: 'ನಿಮ್ಮ ಪ್ರದೇಶದಲ್ಲಿ ಇನ್ನೂ ಯಾವುದೇ ವಿತರಕರು ಅಧಿಕೃತರಾಗಿಲ್ಲ',
    fromDistributors: '{names} ರಿಂದ',
    nothingOnSale: '{brand} ನ ಯಾವುದೂ ಈಗ ಅವರಿಂದ ಮಾರಾಟದಲ್ಲಿಲ್ಲ.',
    itemFrom: '{sku} · {distributor}, {city} ರಿಂದ',
    restricted: 'ಅಧಿಕೃತ ಡೀಲರ್‌ಗಳಿಗೆ ಮಾತ್ರ',
    quantityOf: '{title} ನ ಪ್ರಮಾಣ',
    order: '{title} ಆರ್ಡರ್ ಮಾಡಿ',
  },
});
