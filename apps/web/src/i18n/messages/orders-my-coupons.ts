// "Your coupons" (components/account/my-coupons.tsx): the person's own coupons, each to apply.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const ordersMyCoupons = defineCatalogue('ordersMyCoupons', {
  en: {
    title: 'Your coupons',
    apply: 'Apply<hidden> {code} to your cart</hidden>',
  },
  hi: {
    title: 'आपके कूपन',
    apply: 'लगाएँ<hidden> {code} अपने कार्ट पर</hidden>',
  },
  kn: {
    title: 'ನಿಮ್ಮ ಕೂಪನ್‌ಗಳು',
    apply: 'ಅನ್ವಯಿಸಿ<hidden> {code} ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ</hidden>',
  },
});
