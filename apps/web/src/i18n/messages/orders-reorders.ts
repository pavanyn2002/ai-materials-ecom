// Scheduled reorders' pages (app/account/reorders): the list, a new one, and one reorder.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const ordersReorders = defineCatalogue('ordersReorders', {
  en: {
    listMetaTitle: 'Reorders',
    listEyebrow: 'Your account',
    listTitle: 'Reorders',
    listLede:
      'Materials a site keeps needing, back on their day at today’s prices. You put them in your cart and pay as for any order.',
    saveCart: 'Save your cart as a reorder',
    fromOrder: 'Or start from an order',
    newMetaTitle: 'New reorder',
    eyebrow: 'Reorders',
    newTitle: 'New reorder',
    newLedeOrder:
      'The items of <link>this order</link>, at its quantities and place. On its day we price it again and tell you; nothing is paid until you check out.',
    newLedeCart:
      'The goods in <link>your cart</link> now, at their quantities, for whoever the cart is bought for. On its day we price it again and tell you; nothing is paid until you check out.',
    nameSchedule: 'Name and schedule',
    save: 'Save the reorder',
    oneMetaTitle: 'Your reorder',
    nextOn: 'next on {date}',
    itemsPriced: 'Its items, priced now',
  },
  hi: {
    listMetaTitle: 'रीऑर्डर',
    listEyebrow: 'आपका खाता',
    listTitle: 'रीऑर्डर',
    listLede:
      'साइट को बार-बार चाहिए होने वाला सामान, तय दिन पर आज की कीमतों पर फिर से। आप उसे अपने कार्ट में डालते हैं और किसी भी ऑर्डर की तरह चुकाते हैं।',
    saveCart: 'अपने कार्ट को रीऑर्डर के रूप में सहेजें',
    fromOrder: 'या किसी ऑर्डर से शुरू करें',
    newMetaTitle: 'नया रीऑर्डर',
    eyebrow: 'रीऑर्डर',
    newTitle: 'नया रीऑर्डर',
    newLedeOrder:
      '<link>इस ऑर्डर</link> का सामान, उसी मात्रा और जगह पर। तय दिन पर हम इसकी कीमत फिर से लगाकर आपको बताते हैं; चेकआउट करने तक कुछ नहीं चुकाया जाता।',
    newLedeCart:
      'अभी <link>आपके कार्ट</link> का सामान, उसी मात्रा में, जिसके लिए भी कार्ट खरीदा जा रहा है। तय दिन पर हम इसकी कीमत फिर से लगाकर आपको बताते हैं; चेकआउट करने तक कुछ नहीं चुकाया जाता।',
    nameSchedule: 'नाम और समय-सारणी',
    save: 'रीऑर्डर सहेजें',
    oneMetaTitle: 'आपका रीऑर्डर',
    nextOn: 'अगली बार {date} को',
    itemsPriced: 'इसका सामान, अभी की कीमत पर',
  },
  kn: {
    listMetaTitle: 'ಮರು-ಆರ್ಡರ್‌ಗಳು',
    listEyebrow: 'ನಿಮ್ಮ ಖಾತೆ',
    listTitle: 'ಮರು-ಆರ್ಡರ್‌ಗಳು',
    listLede:
      'ಸೈಟ್‌ಗೆ ಮತ್ತೆ ಮತ್ತೆ ಬೇಕಾಗುವ ಸಾಮಗ್ರಿಗಳು, ಅವುಗಳ ದಿನದಂದು ಇಂದಿನ ಬೆಲೆಗಳಲ್ಲಿ ಮತ್ತೆ. ನೀವು ಅವನ್ನು ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ ಹಾಕಿ ಯಾವುದೇ ಆರ್ಡರ್‌ನಂತೆ ಪಾವತಿಸುತ್ತೀರಿ.',
    saveCart: 'ನಿಮ್ಮ ಕಾರ್ಟ್ ಅನ್ನು ಮರು-ಆರ್ಡರ್ ಆಗಿ ಉಳಿಸಿ',
    fromOrder: 'ಅಥವಾ ಒಂದು ಆರ್ಡರ್‌ನಿಂದ ಆರಂಭಿಸಿ',
    newMetaTitle: 'ಹೊಸ ಮರು-ಆರ್ಡರ್',
    eyebrow: 'ಮರು-ಆರ್ಡರ್‌ಗಳು',
    newTitle: 'ಹೊಸ ಮರು-ಆರ್ಡರ್',
    newLedeOrder:
      '<link>ಈ ಆರ್ಡರ್‌ನ</link> ವಸ್ತುಗಳು, ಅದರ ಪ್ರಮಾಣ ಮತ್ತು ಸ್ಥಳದಲ್ಲಿ. ಆ ದಿನ ನಾವು ಮತ್ತೆ ಬೆಲೆ ಲೆಕ್ಕಹಾಕಿ ನಿಮಗೆ ತಿಳಿಸುತ್ತೇವೆ; ನೀವು ಚೆಕ್‌ಔಟ್ ಮಾಡುವವರೆಗೆ ಏನನ್ನೂ ಪಾವತಿಸುವುದಿಲ್ಲ.',
    newLedeCart:
      'ಈಗ <link>ನಿಮ್ಮ ಕಾರ್ಟ್‌ನಲ್ಲಿರುವ</link> ಸರಕು, ಅವುಗಳ ಪ್ರಮಾಣದಲ್ಲಿ, ಕಾರ್ಟ್ ಯಾರಿಗಾಗಿ ಖರೀದಿಸಲಾಗುತ್ತಿದೆಯೋ ಅವರಿಗಾಗಿ. ಆ ದಿನ ನಾವು ಮತ್ತೆ ಬೆಲೆ ಲೆಕ್ಕಹಾಕಿ ನಿಮಗೆ ತಿಳಿಸುತ್ತೇವೆ; ನೀವು ಚೆಕ್‌ಔಟ್ ಮಾಡುವವರೆಗೆ ಏನನ್ನೂ ಪಾವತಿಸುವುದಿಲ್ಲ.',
    nameSchedule: 'ಹೆಸರು ಮತ್ತು ವೇಳಾಪಟ್ಟಿ',
    save: 'ಮರು-ಆರ್ಡರ್ ಉಳಿಸಿ',
    oneMetaTitle: 'ನಿಮ್ಮ ಮರು-ಆರ್ಡರ್',
    nextOn: 'ಮುಂದಿನದು {date} ರಂದು',
    itemsPriced: 'ಇದರ ವಸ್ತುಗಳು, ಈಗಿನ ಬೆಲೆಯಲ್ಲಿ',
  },
});
