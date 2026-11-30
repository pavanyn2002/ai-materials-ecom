// Referrals in words (lib/account/referrals.ts): outcomes, states, terms, the message to share.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libAccountReferrals = defineCatalogue('libAccountReferrals', {
  en: {
    'outcome.joined':
      'You joined with a friend’s referral code. When your first order is delivered and kept, you each get a coupon.',
    'outcome.joined_trade':
      'Your trade account joined with another business’s referral code. When its first order is delivered and kept, both get points.',
    'outcome.self':
      'That is your own referral code, so it cannot count. Share it with friends instead.',
    'outcome.taken': 'This account has already used a referral code; only one counts.',
    'outcome.existing':
      'Referral codes are for new accounts, used soon after joining. This account is older, so the code cannot count.',
    'outcome.wrong_kind':
      'That is a business’s trade referral code. A trade account enters it on its Trade page.',
    'outcome.wrong_kind_trade':
      'That code is not a trade account’s. Ask the business that referred you for its trade code.',
    'outcome.unknown': 'We do not know that referral code. Check it with whoever sent it.',
    'outcome.unavailable':
      'We could not record the referral code just now; enter it again in a few minutes.',
    'outcome.format': 'A referral code is 8 letters and digits, like K7MP3QXA.',
    'outcome.failed': 'We could not record the referral code; try again.',
    'status.attributed': 'Joined',
    'status.qualified': 'Order kept',
    'status.rewarded': 'Rewarded',
    'status.void': 'Not eligible',
    firstCounts:
      '{kind, select, trade {Its} other {Their}} first order counts once it is delivered and kept past its return window.',
    firstCountsMin:
      '{kind, select, trade {Its} other {Their}} first order of {order} or more counts once it is delivered and kept past its return window.',
    detailQualified:
      '{kind, select, trade {Its} other {Their}} first order was kept. The rewards are on their way.',
    detailRewardedTrade: 'Both trade accounts have their points.',
    detailRewarded: 'You each have a coupon; we sent you yours.',
    detailVoid: 'It did not meet the programme’s rules, so it earns nothing.',
    who: '{kind, select, customer {A friend} other {A business}} who joined on {date}',
    ledeTrade:
      'Refer another business: when its first order is kept, both trade accounts get points.',
    ledeTradePoints:
      'Refer another business: when its first order is kept, each trade account gets {points} points.',
    ledeCoupon:
      'When a friend joins with your code and keeps their first order, you each get a coupon.',
    ledeCouponMin:
      'When a friend joins with your code and keeps their first order of {order} or more, you each get a coupon.',
    ledeReward:
      'When a friend joins with your code and keeps their first order, you each get {reward} off a later order.',
    ledeRewardMin:
      'When a friend joins with your code and keeps their first order of {order} or more, you each get {reward} off a later order.',
    termsTradeShare:
      'Share your trade link or code with another business. It enters the code on its Trade page within {days} days of applying.',
    termsTradeBoth: 'Then both trade accounts get points.',
    termsTradeEach: 'Then each trade account gets {points} points.',
    termsTradePoints:
      'Points are a discount on later orders: never cash, and they cannot be passed on.',
    termsShare:
      'Share your link, or your code for a friend to enter. It counts for a new account, used within {days} days of joining.',
    termsCoupon: 'Then you each get a single-use coupon.',
    termsCouponReward: 'Then you each get a single-use coupon for {reward} off an order.',
    termsCouponRewardMin:
      'Then you each get a single-use coupon for {reward} off an order of {minimum} or more.',
    termsMessage: 'We message you the coupon’s code; type it in your cart’s coupon box.',
    termsRewards:
      'Rewards are discounts: never cash, and they cannot be passed on. One code counts per person, never your own.',
    shareTrade:
      'Open a trade account on {brand} with our code {code}: once your first order is delivered and kept, we both get points. {link}',
    shareTradePoints:
      'Open a trade account on {brand} with our code {code}: once your first order is delivered and kept, we each get {points} points. {link}',
    shareJoin: 'Join me on {brand} with my code {code}. {link}',
    shareJoinReward:
      'Join me on {brand} with my code {code}: once your first order is delivered and kept, we each get {reward} off. {link}',
    shareJoinRewardMin:
      'Join me on {brand} with my code {code}: once your first order of {order} or more is delivered and kept, we each get {reward} off. {link}',
  },
  hi: {
    'outcome.joined':
      'आप किसी दोस्त के रेफ़रल कोड से जुड़े हैं। जब आपका पहला ऑर्डर डिलीवर होकर रखा जाएगा, तो आप दोनों को एक-एक कूपन मिलेगा।',
    'outcome.joined_trade':
      'आपका ट्रेड खाता किसी दूसरे व्यवसाय के रेफ़रल कोड से जुड़ा है। जब इसका पहला ऑर्डर डिलीवर होकर रखा जाएगा, तो दोनों को पॉइंट मिलेंगे।',
    'outcome.self':
      'यह आपका अपना रेफ़रल कोड है, इसलिए यह गिना नहीं जा सकता। इसके बजाय इसे दोस्तों के साथ शेयर करें।',
    'outcome.taken':
      'यह खाता पहले ही एक रेफ़रल कोड इस्तेमाल कर चुका है; सिर्फ़ एक ही गिना जाता है।',
    'outcome.existing':
      'रेफ़रल कोड नए खातों के लिए हैं, जिन्हें जुड़ने के कुछ ही समय बाद इस्तेमाल किया जाए। यह खाता पुराना है, इसलिए कोड गिना नहीं जा सकता।',
    'outcome.wrong_kind':
      'यह किसी व्यवसाय का ट्रेड रेफ़रल कोड है। ट्रेड खाता इसे अपने ट्रेड पेज पर डालता है।',
    'outcome.wrong_kind_trade':
      'यह कोड किसी ट्रेड खाते का नहीं है। जिस व्यवसाय ने आपको रेफ़र किया, उससे उसका ट्रेड कोड माँगें।',
    'outcome.unknown': 'हम इस रेफ़रल कोड को नहीं पहचानते। जिसने इसे भेजा है, उससे जाँच लें।',
    'outcome.unavailable': 'हम अभी रेफ़रल कोड दर्ज नहीं कर सके; कुछ मिनट में इसे फिर से डालें।',
    'outcome.format': 'रेफ़रल कोड 8 अक्षरों और अंकों का होता है, जैसे K7MP3QXA।',
    'outcome.failed': 'हम रेफ़रल कोड दर्ज नहीं कर सके; फिर से कोशिश करें।',
    'status.attributed': 'जुड़ गए',
    'status.qualified': 'ऑर्डर रखा गया',
    'status.rewarded': 'इनाम मिला',
    'status.void': 'पात्र नहीं',
    firstCounts:
      '{kind, select, trade {इसका} other {उनका}} पहला ऑर्डर डिलीवर होकर वापसी की अवधि के बाद भी रखे जाने पर गिना जाता है।',
    firstCountsMin:
      '{kind, select, trade {इसका} other {उनका}} {order} या उससे ज़्यादा का पहला ऑर्डर डिलीवर होकर वापसी की अवधि के बाद भी रखे जाने पर गिना जाता है।',
    detailQualified:
      '{kind, select, trade {इसका} other {उनका}} पहला ऑर्डर रखा गया। इनाम रास्ते में हैं।',
    detailRewardedTrade: 'दोनों ट्रेड खातों को उनके पॉइंट मिल गए हैं।',
    detailRewarded: 'आप दोनों के पास एक-एक कूपन है; आपका कूपन हमने आपको भेज दिया है।',
    detailVoid: 'यह कार्यक्रम के नियमों पर खरा नहीं उतरा, इसलिए इससे कुछ नहीं मिलता।',
    who: '{date} को जुड़ा {kind, select, customer {एक दोस्त} other {एक व्यवसाय}}',
    ledeTrade:
      'किसी दूसरे व्यवसाय को रेफ़र करें: जब उसका पहला ऑर्डर रखा जाएगा, तो दोनों ट्रेड खातों को पॉइंट मिलेंगे।',
    ledeTradePoints:
      'किसी दूसरे व्यवसाय को रेफ़र करें: जब उसका पहला ऑर्डर रखा जाएगा, तो हर ट्रेड खाते को {points} पॉइंट मिलेंगे।',
    ledeCoupon:
      'जब कोई दोस्त आपके कोड से जुड़कर अपना पहला ऑर्डर रखता है, तो आप दोनों को एक-एक कूपन मिलता है।',
    ledeCouponMin:
      'जब कोई दोस्त आपके कोड से जुड़कर {order} या उससे ज़्यादा का अपना पहला ऑर्डर रखता है, तो आप दोनों को एक-एक कूपन मिलता है।',
    ledeReward:
      'जब कोई दोस्त आपके कोड से जुड़कर अपना पहला ऑर्डर रखता है, तो आप दोनों को अगले ऑर्डर पर {reward} की छूट मिलती है।',
    ledeRewardMin:
      'जब कोई दोस्त आपके कोड से जुड़कर {order} या उससे ज़्यादा का अपना पहला ऑर्डर रखता है, तो आप दोनों को अगले ऑर्डर पर {reward} की छूट मिलती है।',
    termsTradeShare:
      'अपना ट्रेड लिंक या कोड किसी दूसरे व्यवसाय के साथ शेयर करें। वह आवेदन करने के {days} दिनों के भीतर अपने ट्रेड पेज पर कोड डालता है।',
    termsTradeBoth: 'फिर दोनों ट्रेड खातों को पॉइंट मिलते हैं।',
    termsTradeEach: 'फिर हर ट्रेड खाते को {points} पॉइंट मिलते हैं।',
    termsTradePoints:
      'पॉइंट आगे के ऑर्डर पर छूट हैं: कभी नकद नहीं, और इन्हें किसी और को नहीं दिया जा सकता।',
    termsShare:
      'अपना लिंक शेयर करें, या दोस्त को डालने के लिए अपना कोड दें। यह किसी नए खाते के लिए गिना जाता है, जब जुड़ने के {days} दिनों के भीतर इस्तेमाल हो।',
    termsCoupon: 'फिर आप दोनों को एक बार इस्तेमाल होने वाला एक-एक कूपन मिलता है।',
    termsCouponReward:
      'फिर आप दोनों को किसी ऑर्डर पर {reward} की छूट वाला, एक बार इस्तेमाल होने वाला कूपन मिलता है।',
    termsCouponRewardMin:
      'फिर आप दोनों को {minimum} या उससे ज़्यादा के ऑर्डर पर {reward} की छूट वाला, एक बार इस्तेमाल होने वाला कूपन मिलता है।',
    termsMessage: 'हम आपको कूपन का कोड मैसेज करते हैं; इसे अपने कार्ट के कूपन बॉक्स में लिखें।',
    termsRewards:
      'इनाम छूट हैं: कभी नकद नहीं, और इन्हें किसी और को नहीं दिया जा सकता। हर व्यक्ति का एक ही कोड गिना जाता है, आपका अपना कभी नहीं।',
    shareTrade:
      'हमारे कोड {code} से {brand} पर ट्रेड खाता खोलें: आपका पहला ऑर्डर डिलीवर होकर रखे जाने पर हम दोनों को पॉइंट मिलेंगे। {link}',
    shareTradePoints:
      'हमारे कोड {code} से {brand} पर ट्रेड खाता खोलें: आपका पहला ऑर्डर डिलीवर होकर रखे जाने पर हम दोनों में से हर एक को {points} पॉइंट मिलेंगे। {link}',
    shareJoin: 'मेरे कोड {code} से {brand} पर मेरे साथ जुड़ें। {link}',
    shareJoinReward:
      'मेरे कोड {code} से {brand} पर मेरे साथ जुड़ें: आपका पहला ऑर्डर डिलीवर होकर रखे जाने पर हम दोनों को {reward} की छूट मिलेगी। {link}',
    shareJoinRewardMin:
      'मेरे कोड {code} से {brand} पर मेरे साथ जुड़ें: आपका {order} या उससे ज़्यादा का पहला ऑर्डर डिलीवर होकर रखे जाने पर हम दोनों को {reward} की छूट मिलेगी। {link}',
  },
  kn: {
    'outcome.joined':
      'ನೀವು ಸ್ನೇಹಿತರ ರೆಫರಲ್ ಕೋಡ್‌ನೊಂದಿಗೆ ಸೇರಿದ್ದೀರಿ. ನಿಮ್ಮ ಮೊದಲ ಆರ್ಡರ್ ತಲುಪಿ ಉಳಿಸಿಕೊಂಡಾಗ, ನಿಮ್ಮಿಬ್ಬರಿಗೂ ತಲಾ ಒಂದು ಕೂಪನ್ ಸಿಗುತ್ತದೆ.',
    'outcome.joined_trade':
      'ನಿಮ್ಮ ಟ್ರೇಡ್ ಖಾತೆ ಇನ್ನೊಂದು ವ್ಯವಹಾರದ ರೆಫರಲ್ ಕೋಡ್‌ನೊಂದಿಗೆ ಸೇರಿದೆ. ಇದರ ಮೊದಲ ಆರ್ಡರ್ ತಲುಪಿ ಉಳಿಸಿಕೊಂಡಾಗ, ಎರಡಕ್ಕೂ ಪಾಯಿಂಟ್‌ಗಳು ಸಿಗುತ್ತವೆ.',
    'outcome.self':
      'ಇದು ನಿಮ್ಮದೇ ರೆಫರಲ್ ಕೋಡ್, ಹಾಗಾಗಿ ಇದು ಲೆಕ್ಕಕ್ಕೆ ಬರುವುದಿಲ್ಲ. ಬದಲಿಗೆ ಇದನ್ನು ಸ್ನೇಹಿತರೊಂದಿಗೆ ಹಂಚಿಕೊಳ್ಳಿ.',
    'outcome.taken': 'ಈ ಖಾತೆ ಈಗಾಗಲೇ ಒಂದು ರೆಫರಲ್ ಕೋಡ್ ಬಳಸಿದೆ; ಒಂದು ಮಾತ್ರ ಲೆಕ್ಕಕ್ಕೆ ಬರುತ್ತದೆ.',
    'outcome.existing':
      'ರೆಫರಲ್ ಕೋಡ್‌ಗಳು ಹೊಸ ಖಾತೆಗಳಿಗೆ, ಸೇರಿದ ಸ್ವಲ್ಪ ಸಮಯದಲ್ಲೇ ಬಳಸಲು. ಈ ಖಾತೆ ಹಳೆಯದು, ಹಾಗಾಗಿ ಕೋಡ್ ಲೆಕ್ಕಕ್ಕೆ ಬರುವುದಿಲ್ಲ.',
    'outcome.wrong_kind':
      'ಇದು ಒಂದು ವ್ಯವಹಾರದ ಟ್ರೇಡ್ ರೆಫರಲ್ ಕೋಡ್. ಟ್ರೇಡ್ ಖಾತೆ ಇದನ್ನು ತನ್ನ ಟ್ರೇಡ್ ಪುಟದಲ್ಲಿ ನಮೂದಿಸುತ್ತದೆ.',
    'outcome.wrong_kind_trade':
      'ಈ ಕೋಡ್ ಟ್ರೇಡ್ ಖಾತೆಯದ್ದಲ್ಲ. ನಿಮ್ಮನ್ನು ರೆಫರ್ ಮಾಡಿದ ವ್ಯವಹಾರದಿಂದ ಅದರ ಟ್ರೇಡ್ ಕೋಡ್ ಕೇಳಿ.',
    'outcome.unknown': 'ಈ ರೆಫರಲ್ ಕೋಡ್ ನಮಗೆ ಗೊತ್ತಿಲ್ಲ. ಕಳುಹಿಸಿದವರೊಂದಿಗೆ ಇದನ್ನು ಪರಿಶೀಲಿಸಿ.',
    'outcome.unavailable':
      'ಸದ್ಯಕ್ಕೆ ರೆಫರಲ್ ಕೋಡ್ ದಾಖಲಿಸಲು ನಮಗೆ ಆಗಲಿಲ್ಲ; ಕೆಲವು ನಿಮಿಷಗಳಲ್ಲಿ ಮತ್ತೆ ನಮೂದಿಸಿ.',
    'outcome.format': 'ರೆಫರಲ್ ಕೋಡ್‌ನಲ್ಲಿ K7MP3QXA ರಂತೆ 8 ಅಕ್ಷರಗಳು ಮತ್ತು ಅಂಕಿಗಳಿರುತ್ತವೆ.',
    'outcome.failed': 'ರೆಫರಲ್ ಕೋಡ್ ದಾಖಲಿಸಲು ನಮಗೆ ಆಗಲಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    'status.attributed': 'ಸೇರಿದ್ದಾರೆ',
    'status.qualified': 'ಆರ್ಡರ್ ಉಳಿಸಿಕೊಳ್ಳಲಾಗಿದೆ',
    'status.rewarded': 'ಬಹುಮಾನ ಸಿಕ್ಕಿದೆ',
    'status.void': 'ಅರ್ಹವಲ್ಲ',
    firstCounts:
      '{kind, select, trade {ಇದರ} other {ಅವರ}} ಮೊದಲ ಆರ್ಡರ್ ತಲುಪಿ, ಹಿಂದಿರುಗಿಸುವ ಅವಧಿ ಮುಗಿದ ನಂತರವೂ ಉಳಿಸಿಕೊಂಡರೆ ಲೆಕ್ಕಕ್ಕೆ ಬರುತ್ತದೆ.',
    firstCountsMin:
      '{kind, select, trade {ಇದರ} other {ಅವರ}} {order} ಅಥವಾ ಹೆಚ್ಚಿನ ಮೊತ್ತದ ಮೊದಲ ಆರ್ಡರ್ ತಲುಪಿ, ಹಿಂದಿರುಗಿಸುವ ಅವಧಿ ಮುಗಿದ ನಂತರವೂ ಉಳಿಸಿಕೊಂಡರೆ ಲೆಕ್ಕಕ್ಕೆ ಬರುತ್ತದೆ.',
    detailQualified:
      '{kind, select, trade {ಇದರ} other {ಅವರ}} ಮೊದಲ ಆರ್ಡರ್ ಉಳಿಸಿಕೊಳ್ಳಲಾಗಿದೆ. ಬಹುಮಾನಗಳು ದಾರಿಯಲ್ಲಿವೆ.',
    detailRewardedTrade: 'ಎರಡೂ ಟ್ರೇಡ್ ಖಾತೆಗಳಿಗೆ ಅವುಗಳ ಪಾಯಿಂಟ್‌ಗಳು ಸಿಕ್ಕಿವೆ.',
    detailRewarded: 'ನಿಮ್ಮಿಬ್ಬರಿಗೂ ತಲಾ ಒಂದು ಕೂಪನ್ ಇದೆ; ನಿಮ್ಮದನ್ನು ನಾವು ನಿಮಗೆ ಕಳುಹಿಸಿದ್ದೇವೆ.',
    detailVoid: 'ಇದು ಕಾರ್ಯಕ್ರಮದ ನಿಯಮಗಳನ್ನು ಪೂರೈಸಲಿಲ್ಲ, ಹಾಗಾಗಿ ಇದರಿಂದ ಏನೂ ಸಿಗುವುದಿಲ್ಲ.',
    who: '{date} ರಂದು ಸೇರಿದ {kind, select, customer {ಒಬ್ಬ ಸ್ನೇಹಿತರು} other {ಒಂದು ವ್ಯವಹಾರ}}',
    ledeTrade:
      'ಇನ್ನೊಂದು ವ್ಯವಹಾರವನ್ನು ರೆಫರ್ ಮಾಡಿ: ಅದರ ಮೊದಲ ಆರ್ಡರ್ ಉಳಿಸಿಕೊಂಡಾಗ, ಎರಡೂ ಟ್ರೇಡ್ ಖಾತೆಗಳಿಗೆ ಪಾಯಿಂಟ್‌ಗಳು ಸಿಗುತ್ತವೆ.',
    ledeTradePoints:
      'ಇನ್ನೊಂದು ವ್ಯವಹಾರವನ್ನು ರೆಫರ್ ಮಾಡಿ: ಅದರ ಮೊದಲ ಆರ್ಡರ್ ಉಳಿಸಿಕೊಂಡಾಗ, ಪ್ರತಿ ಟ್ರೇಡ್ ಖಾತೆಗೆ {points} ಪಾಯಿಂಟ್‌ಗಳು ಸಿಗುತ್ತವೆ.',
    ledeCoupon:
      'ಸ್ನೇಹಿತರು ನಿಮ್ಮ ಕೋಡ್‌ನೊಂದಿಗೆ ಸೇರಿ ತಮ್ಮ ಮೊದಲ ಆರ್ಡರ್ ಉಳಿಸಿಕೊಂಡಾಗ, ನಿಮ್ಮಿಬ್ಬರಿಗೂ ತಲಾ ಒಂದು ಕೂಪನ್ ಸಿಗುತ್ತದೆ.',
    ledeCouponMin:
      'ಸ್ನೇಹಿತರು ನಿಮ್ಮ ಕೋಡ್‌ನೊಂದಿಗೆ ಸೇರಿ {order} ಅಥವಾ ಹೆಚ್ಚಿನ ಮೊತ್ತದ ತಮ್ಮ ಮೊದಲ ಆರ್ಡರ್ ಉಳಿಸಿಕೊಂಡಾಗ, ನಿಮ್ಮಿಬ್ಬರಿಗೂ ತಲಾ ಒಂದು ಕೂಪನ್ ಸಿಗುತ್ತದೆ.',
    ledeReward:
      'ಸ್ನೇಹಿತರು ನಿಮ್ಮ ಕೋಡ್‌ನೊಂದಿಗೆ ಸೇರಿ ತಮ್ಮ ಮೊದಲ ಆರ್ಡರ್ ಉಳಿಸಿಕೊಂಡಾಗ, ನಿಮ್ಮಿಬ್ಬರಿಗೂ ಮುಂದಿನ ಆರ್ಡರ್‌ನಲ್ಲಿ {reward} ರಿಯಾಯಿತಿ ಸಿಗುತ್ತದೆ.',
    ledeRewardMin:
      'ಸ್ನೇಹಿತರು ನಿಮ್ಮ ಕೋಡ್‌ನೊಂದಿಗೆ ಸೇರಿ {order} ಅಥವಾ ಹೆಚ್ಚಿನ ಮೊತ್ತದ ತಮ್ಮ ಮೊದಲ ಆರ್ಡರ್ ಉಳಿಸಿಕೊಂಡಾಗ, ನಿಮ್ಮಿಬ್ಬರಿಗೂ ಮುಂದಿನ ಆರ್ಡರ್‌ನಲ್ಲಿ {reward} ರಿಯಾಯಿತಿ ಸಿಗುತ್ತದೆ.',
    termsTradeShare:
      'ನಿಮ್ಮ ಟ್ರೇಡ್ ಲಿಂಕ್ ಅಥವಾ ಕೋಡ್ ಅನ್ನು ಇನ್ನೊಂದು ವ್ಯವಹಾರದೊಂದಿಗೆ ಹಂಚಿಕೊಳ್ಳಿ. ಅದು ಅರ್ಜಿ ಸಲ್ಲಿಸಿದ {days} ದಿನಗಳೊಳಗೆ ತನ್ನ ಟ್ರೇಡ್ ಪುಟದಲ್ಲಿ ಕೋಡ್ ನಮೂದಿಸುತ್ತದೆ.',
    termsTradeBoth: 'ನಂತರ ಎರಡೂ ಟ್ರೇಡ್ ಖಾತೆಗಳಿಗೆ ಪಾಯಿಂಟ್‌ಗಳು ಸಿಗುತ್ತವೆ.',
    termsTradeEach: 'ನಂತರ ಪ್ರತಿ ಟ್ರೇಡ್ ಖಾತೆಗೆ {points} ಪಾಯಿಂಟ್‌ಗಳು ಸಿಗುತ್ತವೆ.',
    termsTradePoints:
      'ಪಾಯಿಂಟ್‌ಗಳು ಮುಂದಿನ ಆರ್ಡರ್‌ಗಳ ಮೇಲಿನ ರಿಯಾಯಿತಿ: ಎಂದಿಗೂ ನಗದು ಅಲ್ಲ, ಮತ್ತು ಇವುಗಳನ್ನು ಬೇರೆಯವರಿಗೆ ವರ್ಗಾಯಿಸಲು ಆಗುವುದಿಲ್ಲ.',
    termsShare:
      'ನಿಮ್ಮ ಲಿಂಕ್ ಹಂಚಿಕೊಳ್ಳಿ, ಅಥವಾ ಸ್ನೇಹಿತರು ನಮೂದಿಸಲು ನಿಮ್ಮ ಕೋಡ್ ಕೊಡಿ. ಸೇರಿದ {days} ದಿನಗಳೊಳಗೆ ಬಳಸಿದರೆ, ಇದು ಹೊಸ ಖಾತೆಗೆ ಲೆಕ್ಕಕ್ಕೆ ಬರುತ್ತದೆ.',
    termsCoupon: 'ನಂತರ ನಿಮ್ಮಿಬ್ಬರಿಗೂ ತಲಾ ಒಂದು ಒಮ್ಮೆ ಬಳಸುವ ಕೂಪನ್ ಸಿಗುತ್ತದೆ.',
    termsCouponReward:
      'ನಂತರ ನಿಮ್ಮಿಬ್ಬರಿಗೂ ಒಂದು ಆರ್ಡರ್‌ನಲ್ಲಿ {reward} ರಿಯಾಯಿತಿಯ, ಒಮ್ಮೆ ಬಳಸುವ ಕೂಪನ್ ಸಿಗುತ್ತದೆ.',
    termsCouponRewardMin:
      'ನಂತರ ನಿಮ್ಮಿಬ್ಬರಿಗೂ {minimum} ಅಥವಾ ಹೆಚ್ಚಿನ ಮೊತ್ತದ ಆರ್ಡರ್‌ನಲ್ಲಿ {reward} ರಿಯಾಯಿತಿಯ, ಒಮ್ಮೆ ಬಳಸುವ ಕೂಪನ್ ಸಿಗುತ್ತದೆ.',
    termsMessage:
      'ಕೂಪನ್ ಕೋಡ್ ಅನ್ನು ನಾವು ನಿಮಗೆ ಸಂದೇಶದಲ್ಲಿ ಕಳುಹಿಸುತ್ತೇವೆ; ಅದನ್ನು ನಿಮ್ಮ ಕಾರ್ಟ್‌ನ ಕೂಪನ್ ಬಾಕ್ಸ್‌ನಲ್ಲಿ ಟೈಪ್ ಮಾಡಿ.',
    termsRewards:
      'ಬಹುಮಾನಗಳು ರಿಯಾಯಿತಿಗಳು: ಎಂದಿಗೂ ನಗದು ಅಲ್ಲ, ಮತ್ತು ಇವುಗಳನ್ನು ಬೇರೆಯವರಿಗೆ ವರ್ಗಾಯಿಸಲು ಆಗುವುದಿಲ್ಲ. ಪ್ರತಿ ವ್ಯಕ್ತಿಗೆ ಒಂದು ಕೋಡ್ ಮಾತ್ರ ಲೆಕ್ಕಕ್ಕೆ ಬರುತ್ತದೆ, ನಿಮ್ಮದೇ ಕೋಡ್ ಎಂದಿಗೂ ಅಲ್ಲ.',
    shareTrade:
      'ನಮ್ಮ ಕೋಡ್ {code} ಬಳಸಿ {brand} ನಲ್ಲಿ ಟ್ರೇಡ್ ಖಾತೆ ತೆರೆಯಿರಿ: ನಿಮ್ಮ ಮೊದಲ ಆರ್ಡರ್ ತಲುಪಿ ಉಳಿಸಿಕೊಂಡಾಗ, ನಮ್ಮಿಬ್ಬರಿಗೂ ಪಾಯಿಂಟ್‌ಗಳು ಸಿಗುತ್ತವೆ. {link}',
    shareTradePoints:
      'ನಮ್ಮ ಕೋಡ್ {code} ಬಳಸಿ {brand} ನಲ್ಲಿ ಟ್ರೇಡ್ ಖಾತೆ ತೆರೆಯಿರಿ: ನಿಮ್ಮ ಮೊದಲ ಆರ್ಡರ್ ತಲುಪಿ ಉಳಿಸಿಕೊಂಡಾಗ, ನಮ್ಮಿಬ್ಬರಿಗೂ ತಲಾ {points} ಪಾಯಿಂಟ್‌ಗಳು ಸಿಗುತ್ತವೆ. {link}',
    shareJoin: 'ನನ್ನ ಕೋಡ್ {code} ಬಳಸಿ {brand} ನಲ್ಲಿ ನನ್ನೊಂದಿಗೆ ಸೇರಿ. {link}',
    shareJoinReward:
      'ನನ್ನ ಕೋಡ್ {code} ಬಳಸಿ {brand} ನಲ್ಲಿ ನನ್ನೊಂದಿಗೆ ಸೇರಿ: ನಿಮ್ಮ ಮೊದಲ ಆರ್ಡರ್ ತಲುಪಿ ಉಳಿಸಿಕೊಂಡಾಗ, ನಮ್ಮಿಬ್ಬರಿಗೂ ತಲಾ {reward} ರಿಯಾಯಿತಿ ಸಿಗುತ್ತದೆ. {link}',
    shareJoinRewardMin:
      'ನನ್ನ ಕೋಡ್ {code} ಬಳಸಿ {brand} ನಲ್ಲಿ ನನ್ನೊಂದಿಗೆ ಸೇರಿ: ನಿಮ್ಮ {order} ಅಥವಾ ಹೆಚ್ಚಿನ ಮೊತ್ತದ ಮೊದಲ ಆರ್ಡರ್ ತಲುಪಿ ಉಳಿಸಿಕೊಂಡಾಗ, ನಮ್ಮಿಬ್ಬರಿಗೂ ತಲಾ {reward} ರಿಯಾಯಿತಿ ಸಿಗುತ್ತದೆ. {link}',
  },
});
