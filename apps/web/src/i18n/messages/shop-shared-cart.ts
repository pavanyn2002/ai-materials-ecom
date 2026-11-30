// Shared carts: sharing the cart as a link, the shared cart as its recipient sees it, what a take
// skipped, and the sharer's list of links.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const shopSharedCart = defineCatalogue('shopSharedCart', {
  en: {
    quantity: 'Quantity: {quantity}',
    linesLabel: 'What is in this cart',
    summary: 'Summary',
    canDeliver: 'Can be delivered to {where}',
    notSoldNow: 'Not sold here now',
    goodsWithGst: 'Goods with GST',
    summaryNote:
      'Prices are today’s, and nothing is held for you. Delivery charges and dates are worked out for your address at checkout. You pay for these yourself; whoever shared this link is not paid or charged.',
    nothingDeliverable:
      'Nothing here can be delivered to {where} now. Choose another place above, or ask whoever shared it.',
    approveAndPay: 'Approve and pay',
    addsSome:
      'Adds the {things} sold here to your cart, replacing the quantity of any already in it; you check out from there.',
    addsAll:
      'Adds these to your cart, replacing the quantity of any already in it; you check out from there.',
    signInFirst:
      'Sign in with a code first (it makes an account if you have none); you come back here.',
    worksUntil: 'This link works until {date}.',
    notAdded: 'Not added to your cart',
    fromBoard: 'These approved things from your client’s board are not in it:',
    notSoldShared:
      'These are not sold for delivery to {where} now, at least not at the shared quantity:',
    ready: 'Your link is ready',
    linkLabel: 'Link to this cart',
    copy: 'Copy the link',
    shownOnce:
      'We show this link once, so copy it now. It works until {date}. Whoever opens it sees these things at today’s prices for their place and pays for them themselves; you are not paid or charged. <link>See when it is opened</link>',
    shareThisCart: 'Share this cart',
    sendLink:
      'Send a link to whoever pays, such as your client. They see these things priced for their place and pay for them themselves. The link works for {days} days.',
    noteLabel: 'A note for them (optional)',
    making: 'Making the link…',
    make: 'Make the link',
    metaTitle: 'Shared carts',
    eyebrow: 'Your account',
    title: 'Shared carts',
    lede: 'Links to carts you shared with whoever pays. Each works for {days} days; you see when it was opened and bought, never who opened it.',
    loadFailed: 'We could not load your shared carts; refresh to try again.',
    emptyTitle: 'No shared carts yet',
    emptyBody:
      'Fill your cart with what a job needs, then choose “Share this cart” there to send it to your client.',
    goToCart: 'Go to your cart',
    listLabel: 'Your shared carts',
    revokeLabel: 'Revoke the link shared {at}',
    revoke: 'Revoke',
  },
  hi: {
    quantity: 'मात्रा: {quantity}',
    linesLabel: 'इस कार्ट में क्या है',
    summary: 'सारांश',
    canDeliver: '{where} पर डिलीवर हो सकता है',
    notSoldNow: 'अभी यहाँ नहीं बिकता',
    goodsWithGst: 'GST सहित सामान',
    summaryNote:
      'कीमतें आज की हैं, और आपके लिए कुछ भी रोका नहीं गया है। डिलीवरी शुल्क और तारीखें चेकआउट पर आपके पते के हिसाब से तय होती हैं। इनका भुगतान आप खुद करते हैं; जिसने यह लिंक साझा किया उसे न कोई पैसा मिलता है, न उससे लिया जाता है।',
    nothingDeliverable:
      'यहाँ की कोई भी चीज़ अभी {where} पर डिलीवर नहीं हो सकती। ऊपर कोई दूसरी जगह चुनें, या जिसने इसे साझा किया उससे पूछें।',
    approveAndPay: 'मंज़ूर करें और भुगतान करें',
    addsSome:
      'यहाँ बिकने वाली {things} आपके कार्ट में जुड़ जाती हैं, और जो पहले से उसमें हैं उनकी मात्रा बदल जाती है; चेकआउट वहीं से करें।',
    addsAll:
      'ये चीज़ें आपके कार्ट में जुड़ जाती हैं, और जो पहले से उसमें हैं उनकी मात्रा बदल जाती है; चेकआउट वहीं से करें।',
    signInFirst: 'पहले कोड से साइन इन करें (खाता न हो तो बन जाता है); आप यहीं वापस आएँगे।',
    worksUntil: 'यह लिंक {date} तक चलेगा।',
    notAdded: 'आपके कार्ट में नहीं जोड़ा गया',
    fromBoard: 'आपके क्लाइंट के बोर्ड की ये मंज़ूर चीज़ें इसमें नहीं हैं:',
    notSoldShared:
      'ये अभी {where} पर डिलीवरी के लिए नहीं बिकतीं, कम से कम साझा की गई मात्रा में तो नहीं:',
    ready: 'आपका लिंक तैयार है',
    linkLabel: 'इस कार्ट का लिंक',
    copy: 'लिंक कॉपी करें',
    shownOnce:
      'हम यह लिंक सिर्फ़ एक बार दिखाते हैं, इसलिए इसे अभी कॉपी कर लें। यह {date} तक चलेगा। जो इसे खोलेगा वह ये चीज़ें अपनी जगह के लिए आज की कीमतों पर देखेगा और इनका भुगतान खुद करेगा; आपको न कोई पैसा मिलता है, न आपसे लिया जाता है। <link>देखें कि इसे कब खोला गया</link>',
    shareThisCart: 'यह कार्ट साझा करें',
    sendLink:
      'जो भुगतान करेगा, जैसे आपका क्लाइंट, उसे एक लिंक भेजें। वह ये चीज़ें अपनी जगह की कीमतों पर देखेगा और इनका भुगतान खुद करेगा। लिंक {days} दिन चलता है।',
    noteLabel: 'उनके लिए एक नोट (वैकल्पिक)',
    making: 'लिंक बन रहा है…',
    make: 'लिंक बनाएँ',
    metaTitle: 'साझा किए गए कार्ट',
    eyebrow: 'आपका खाता',
    title: 'साझा किए गए कार्ट',
    lede: 'उन कार्ट के लिंक जो आपने भुगतान करने वालों के साथ साझा किए। हर लिंक {days} दिन चलता है; आप देख सकते हैं कि वह कब खोला गया और कब खरीदा गया, यह कभी नहीं कि किसने खोला।',
    loadFailed:
      'हम आपके साझा किए गए कार्ट नहीं ला सके; फिर से कोशिश करने के लिए पेज रीफ़्रेश करें।',
    emptyTitle: 'अभी कोई साझा किया गया कार्ट नहीं',
    emptyBody:
      'किसी काम के लिए ज़रूरी चीज़ें अपने कार्ट में डालें, फिर वहाँ “यह कार्ट साझा करें” चुनकर उसे अपने क्लाइंट को भेजें।',
    goToCart: 'अपने कार्ट पर जाएँ',
    listLabel: 'आपके साझा किए गए कार्ट',
    revokeLabel: '{at} साझा किया गया लिंक रद्द करें',
    revoke: 'रद्द करें',
  },
  kn: {
    quantity: 'ಪ್ರಮಾಣ: {quantity}',
    linesLabel: 'ಈ ಕಾರ್ಟ್‌ನಲ್ಲಿ ಏನಿದೆ',
    summary: 'ಸಾರಾಂಶ',
    canDeliver: '{where} ಗೆ ತಲುಪಿಸಬಹುದು',
    notSoldNow: 'ಈಗ ಇಲ್ಲಿ ಮಾರಾಟವಿಲ್ಲ',
    goodsWithGst: 'GST ಸೇರಿ ಸರಕುಗಳು',
    summaryNote:
      'ಬೆಲೆಗಳು ಇಂದಿನವು, ಮತ್ತು ನಿಮಗಾಗಿ ಏನನ್ನೂ ಕಾಯ್ದಿರಿಸಿಲ್ಲ. ತಲುಪಿಸುವ ಶುಲ್ಕ ಮತ್ತು ದಿನಾಂಕಗಳನ್ನು ಚೆಕ್‌ಔಟ್‌ನಲ್ಲಿ ನಿಮ್ಮ ವಿಳಾಸಕ್ಕೆ ಲೆಕ್ಕ ಹಾಕಲಾಗುತ್ತದೆ. ಇವುಗಳಿಗೆ ನೀವೇ ಪಾವತಿಸುತ್ತೀರಿ; ಈ ಲಿಂಕ್ ಹಂಚಿಕೊಂಡವರಿಗೆ ಹಣ ಸಿಗುವುದಿಲ್ಲ, ಅವರಿಂದ ಹಣ ಪಡೆಯುವುದೂ ಇಲ್ಲ.',
    nothingDeliverable:
      'ಇಲ್ಲಿರುವ ಯಾವುದನ್ನೂ ಈಗ {where} ಗೆ ತಲುಪಿಸಲಾಗುವುದಿಲ್ಲ. ಮೇಲೆ ಬೇರೆ ಸ್ಥಳ ಆರಿಸಿ, ಅಥವಾ ಹಂಚಿಕೊಂಡವರನ್ನು ಕೇಳಿ.',
    approveAndPay: 'ಒಪ್ಪಿ ಪಾವತಿಸಿ',
    addsSome:
      'ಇಲ್ಲಿ ಮಾರಾಟವಾಗುವ {things} ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ ಸೇರುತ್ತವೆ, ಈಗಾಗಲೇ ಅದರಲ್ಲಿರುವವುಗಳ ಪ್ರಮಾಣ ಬದಲಾಗುತ್ತದೆ; ಅಲ್ಲಿಂದಲೇ ಚೆಕ್‌ಔಟ್ ಮಾಡಿ.',
    addsAll:
      'ಇವು ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ ಸೇರುತ್ತವೆ, ಈಗಾಗಲೇ ಅದರಲ್ಲಿರುವವುಗಳ ಪ್ರಮಾಣ ಬದಲಾಗುತ್ತದೆ; ಅಲ್ಲಿಂದಲೇ ಚೆಕ್‌ಔಟ್ ಮಾಡಿ.',
    signInFirst:
      'ಮೊದಲು ಕೋಡ್‌ನೊಂದಿಗೆ ಸೈನ್ ಇನ್ ಮಾಡಿ (ಖಾತೆ ಇಲ್ಲದಿದ್ದರೆ ಅದು ಹೊಸದನ್ನು ಮಾಡುತ್ತದೆ); ನೀವು ಇಲ್ಲಿಗೇ ಹಿಂದಿರುಗುತ್ತೀರಿ.',
    worksUntil: 'ಈ ಲಿಂಕ್ {date} ವರೆಗೆ ಕೆಲಸ ಮಾಡುತ್ತದೆ.',
    notAdded: 'ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ ಸೇರಿಸಲಾಗಿಲ್ಲ',
    fromBoard: 'ನಿಮ್ಮ ಕ್ಲೈಂಟ್‌ನ ಬೋರ್ಡ್‌ನ ಈ ಒಪ್ಪಿದ ವಸ್ತುಗಳು ಇದರಲ್ಲಿಲ್ಲ:',
    notSoldShared:
      'ಇವು ಈಗ {where} ಗೆ ತಲುಪಿಸಲು ಮಾರಾಟವಾಗುತ್ತಿಲ್ಲ, ಕನಿಷ್ಠ ಹಂಚಿಕೊಂಡ ಪ್ರಮಾಣದಲ್ಲಂತೂ ಇಲ್ಲ:',
    ready: 'ನಿಮ್ಮ ಲಿಂಕ್ ಸಿದ್ಧವಾಗಿದೆ',
    linkLabel: 'ಈ ಕಾರ್ಟ್‌ನ ಲಿಂಕ್',
    copy: 'ಲಿಂಕ್ ನಕಲಿಸಿ',
    shownOnce:
      'ನಾವು ಈ ಲಿಂಕ್ ಅನ್ನು ಒಮ್ಮೆ ಮಾತ್ರ ತೋರಿಸುತ್ತೇವೆ, ಆದ್ದರಿಂದ ಈಗಲೇ ನಕಲಿಸಿ. ಇದು {date} ವರೆಗೆ ಕೆಲಸ ಮಾಡುತ್ತದೆ. ಇದನ್ನು ತೆರೆಯುವವರು ಈ ವಸ್ತುಗಳನ್ನು ತಮ್ಮ ಸ್ಥಳದ ಇಂದಿನ ಬೆಲೆಗಳಲ್ಲಿ ನೋಡಿ ತಾವೇ ಪಾವತಿಸುತ್ತಾರೆ; ನಿಮಗೆ ಹಣ ಸಿಗುವುದಿಲ್ಲ, ನಿಮ್ಮಿಂದ ಪಡೆಯುವುದೂ ಇಲ್ಲ. <link>ಇದನ್ನು ಯಾವಾಗ ತೆರೆಯಲಾಯಿತು ಎಂದು ನೋಡಿ</link>',
    shareThisCart: 'ಈ ಕಾರ್ಟ್ ಹಂಚಿಕೊಳ್ಳಿ',
    sendLink:
      'ಪಾವತಿಸುವವರಿಗೆ, ಉದಾಹರಣೆಗೆ ನಿಮ್ಮ ಕ್ಲೈಂಟ್‌ಗೆ, ಲಿಂಕ್ ಕಳುಹಿಸಿ. ಅವರು ಈ ವಸ್ತುಗಳನ್ನು ತಮ್ಮ ಸ್ಥಳದ ಬೆಲೆಗಳಲ್ಲಿ ನೋಡಿ ತಾವೇ ಪಾವತಿಸುತ್ತಾರೆ. ಲಿಂಕ್ {days} ದಿನ ಕೆಲಸ ಮಾಡುತ್ತದೆ.',
    noteLabel: 'ಅವರಿಗಾಗಿ ಒಂದು ಟಿಪ್ಪಣಿ (ಐಚ್ಛಿಕ)',
    making: 'ಲಿಂಕ್ ತಯಾರಾಗುತ್ತಿದೆ…',
    make: 'ಲಿಂಕ್ ಮಾಡಿ',
    metaTitle: 'ಹಂಚಿಕೊಂಡ ಕಾರ್ಟ್‌ಗಳು',
    eyebrow: 'ನಿಮ್ಮ ಖಾತೆ',
    title: 'ಹಂಚಿಕೊಂಡ ಕಾರ್ಟ್‌ಗಳು',
    lede: 'ಪಾವತಿಸುವವರೊಂದಿಗೆ ನೀವು ಹಂಚಿಕೊಂಡ ಕಾರ್ಟ್‌ಗಳ ಲಿಂಕ್‌ಗಳು. ಪ್ರತಿಯೊಂದೂ {days} ದಿನ ಕೆಲಸ ಮಾಡುತ್ತದೆ; ಅದನ್ನು ಯಾವಾಗ ತೆರೆಯಲಾಯಿತು ಮತ್ತು ಖರೀದಿಸಲಾಯಿತು ಎಂದು ನೀವು ನೋಡುತ್ತೀರಿ, ಯಾರು ತೆರೆದರು ಎಂಬುದನ್ನು ಎಂದಿಗೂ ಅಲ್ಲ.',
    loadFailed:
      'ನಿಮ್ಮ ಹಂಚಿಕೊಂಡ ಕಾರ್ಟ್‌ಗಳನ್ನು ತರಲಾಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಲು ಪುಟವನ್ನು ರಿಫ್ರೆಶ್ ಮಾಡಿ.',
    emptyTitle: 'ಇನ್ನೂ ಯಾವುದೇ ಹಂಚಿಕೊಂಡ ಕಾರ್ಟ್ ಇಲ್ಲ',
    emptyBody:
      'ಒಂದು ಕೆಲಸಕ್ಕೆ ಬೇಕಾದುದನ್ನು ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ ಹಾಕಿ, ನಂತರ ಅಲ್ಲಿ “ಈ ಕಾರ್ಟ್ ಹಂಚಿಕೊಳ್ಳಿ” ಆರಿಸಿ ನಿಮ್ಮ ಕ್ಲೈಂಟ್‌ಗೆ ಕಳುಹಿಸಿ.',
    goToCart: 'ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ ಹೋಗಿ',
    listLabel: 'ನಿಮ್ಮ ಹಂಚಿಕೊಂಡ ಕಾರ್ಟ್‌ಗಳು',
    revokeLabel: '{at} ಹಂಚಿಕೊಂಡ ಲಿಂಕ್ ರದ್ದುಮಾಡಿ',
    revoke: 'ರದ್ದುಮಾಡಿ',
  },
});
