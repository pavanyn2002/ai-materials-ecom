// Hindi and Kannada platform message templates (R3-02, docs/design/i18n.md §5, U8, U9, U15):
// `<key>.hi` and `<key>.kn` of every English message seed that reaches a customer or a vendor;
// staff-only messages (CRM, reconciliation, settings, SLA breaches and claim refunds to Ops lists)
// stay English (D31). Each translation keeps its English seed's category, channels, Handlebars
// expressions and HTML tags, and seeds with its variables schema and example (checked by
// test/templates-languages.test.ts). Comms sends a person `<key>.<lang>` once published, else
// the English `<key>` (`localisedTemplateKey` in @platform/contracts/locales).
//
// These texts are MACHINE DRAFTS for the owner's translator to review before launch (PRD §13.1;
// R3 plan W2): the seeds are named "(Hindi, draft)" and "(Kannada, draft)". The WhatsApp and SMS
// texts of each language need their own provider registration (docs/design/messaging.md M1);
// until a language's text is approved on a phone channel, its readers get English there.
// Money, dates and numbers keep their en-IN form in every language (U7): Latin digits only.
import { localisedTemplateKey } from '@platform/contracts/locales';
import type { MessageSeed } from './seeds';
import { HANDOFF_TRANSLATIONS } from './seeds-handoffs-languages';

export interface MessageTranslation {
  hi: Record<string, unknown>;
  kn: Record<string, unknown>;
}

/** Per English base key, the full message content in Hindi and in Kannada. */
export const MESSAGE_TRANSLATIONS: Readonly<Record<string, MessageTranslation>> = {
  // Support desk, to the customer (support.md §5).
  'support.ticket.opened': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{#if grievance}}हमें आपकी शिकायत मिल गई है (संदर्भ {{reference}})। हमारे शिकायत अधिकारी इसे {{settings.support.deadlines.grievance.resolve_days}} दिनों के भीतर सुलझाएँगे और आपको जानकारी देते रहेंगे।{{else}}हमें आपका अनुरोध मिल गया है (संदर्भ {{reference}})। हम एक दिन के भीतर जवाब देंगे।{{/if}}',
        },
        email: {
          subject: '{{brand.name}}: हमें आपका अनुरोध मिल गया है',
          body: '<p>{{#if grievance}}हमें आपकी शिकायत मिल गई है (संदर्भ {{reference}})। हमारे शिकायत अधिकारी इसे {{settings.support.deadlines.grievance.resolve_days}} दिनों के भीतर सुलझाएँगे और आपको जानकारी देते रहेंगे।{{else}}हमें आपका अनुरोध मिल गया है (संदर्भ {{reference}})। हम एक दिन के भीतर जवाब देंगे।{{/if}}</p><p><a href="{{link}}">अपना अनुरोध देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{#if grievance}}ನಿಮ್ಮ ದೂರು ನಮಗೆ ತಲುಪಿದೆ (ಉಲ್ಲೇಖ {{reference}}). ನಮ್ಮ ದೂರು ಅಧಿಕಾರಿ ಇದನ್ನು {{settings.support.deadlines.grievance.resolve_days}} ದಿನಗಳ ಒಳಗೆ ಪರಿಹರಿಸುತ್ತಾರೆ ಮತ್ತು ನಿಮಗೆ ಮಾಹಿತಿ ನೀಡುತ್ತಿರುತ್ತಾರೆ.{{else}}ನಿಮ್ಮ ವಿನಂತಿ ನಮಗೆ ತಲುಪಿದೆ (ಉಲ್ಲೇಖ {{reference}}). ನಾವು ಒಂದು ದಿನದೊಳಗೆ ಉತ್ತರಿಸುತ್ತೇವೆ.{{/if}}',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ವಿನಂತಿ ನಮಗೆ ತಲುಪಿದೆ',
          body: '<p>{{#if grievance}}ನಿಮ್ಮ ದೂರು ನಮಗೆ ತಲುಪಿದೆ (ಉಲ್ಲೇಖ {{reference}}). ನಮ್ಮ ದೂರು ಅಧಿಕಾರಿ ಇದನ್ನು {{settings.support.deadlines.grievance.resolve_days}} ದಿನಗಳ ಒಳಗೆ ಪರಿಹರಿಸುತ್ತಾರೆ ಮತ್ತು ನಿಮಗೆ ಮಾಹಿತಿ ನೀಡುತ್ತಿರುತ್ತಾರೆ.{{else}}ನಿಮ್ಮ ವಿನಂತಿ ನಮಗೆ ತಲುಪಿದೆ (ಉಲ್ಲೇಖ {{reference}}). ನಾವು ಒಂದು ದಿನದೊಳಗೆ ಉತ್ತರಿಸುತ್ತೇವೆ.{{/if}}</p><p><a href="{{link}}">ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'support.ticket.replied': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'हमने आपके अनुरोध {{reference}} का जवाब दिया है।',
        },
        email: {
          subject: '{{brand.name}}: आपके अनुरोध का जवाब',
          body: '<p>हमने आपके अनुरोध {{reference}} का जवाब दिया है।</p><p><a href="{{link}}">जवाब पढ़ें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ವಿನಂತಿ {{reference}} ಗೆ ನಾವು ಉತ್ತರಿಸಿದ್ದೇವೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ವಿನಂತಿಗೆ ಉತ್ತರ',
          body: '<p>ನಿಮ್ಮ ವಿನಂತಿ {{reference}} ಗೆ ನಾವು ಉತ್ತರಿಸಿದ್ದೇವೆ.</p><p><a href="{{link}}">ಉತ್ತರವನ್ನು ಓದಿ</a></p>',
        },
      },
    },
  },
  'support.ticket.resolved': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपका अनुरोध {{reference}} हल हो गया है। अगर ऐसा नहीं है, तो {{settings.support.tickets.reopen_days}} दिनों के भीतर जवाब दें, हम इसे फिर से खोल देंगे। हमारी सेवा कैसी रही?',
        },
        email: {
          subject: '{{brand.name}}: आपका अनुरोध हल हो गया है',
          body: '<p>आपका अनुरोध {{reference}} हल हो गया है। अगर ऐसा नहीं है, तो {{settings.support.tickets.reopen_days}} दिनों के भीतर जवाब दें, हम इसे फिर से खोल देंगे। हमारी सेवा कैसी रही?</p><p><a href="{{link}}">देखें कि इसे कैसे हल किया गया और हमें रेटिंग दें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ವಿನಂತಿ {{reference}} ಪರಿಹಾರವಾಗಿದೆ. ಹಾಗಾಗದಿದ್ದರೆ, {{settings.support.tickets.reopen_days}} ದಿನಗಳ ಒಳಗೆ ಉತ್ತರಿಸಿ, ನಾವು ಅದನ್ನು ಮತ್ತೆ ತೆರೆಯುತ್ತೇವೆ. ನಮ್ಮ ಸೇವೆ ಹೇಗಿತ್ತು?',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ವಿನಂತಿ ಪರಿಹಾರವಾಗಿದೆ',
          body: '<p>ನಿಮ್ಮ ವಿನಂತಿ {{reference}} ಪರಿಹಾರವಾಗಿದೆ. ಹಾಗಾಗದಿದ್ದರೆ, {{settings.support.tickets.reopen_days}} ದಿನಗಳ ಒಳಗೆ ಉತ್ತರಿಸಿ, ನಾವು ಅದನ್ನು ಮತ್ತೆ ತೆರೆಯುತ್ತೇವೆ. ನಮ್ಮ ಸೇವೆ ಹೇಗಿತ್ತು?</p><p><a href="{{link}}">ಇದನ್ನು ಹೇಗೆ ಪರಿಹರಿಸಲಾಯಿತು ಎಂದು ನೋಡಿ ಮತ್ತು ನಮಗೆ ರೇಟಿಂಗ್ ನೀಡಿ</a></p>',
        },
      },
    },
  },

  // The warranty wallet, to the customer (warranties.md §6).
  'aftersales.warranty.registered': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{title}} की वारंटी आपके वॉलेट में है, {{date endsOn}} तक मान्य। शर्तों के साथ रखने के लिए वारंटी कार्ड या बिल जोड़ें।',
        },
        email: {
          subject: '{{brand.name}}: एक वारंटी आपके वॉलेट में है',
          body: '<p>{{title}} की वारंटी आपके वॉलेट में है, {{date endsOn}} तक मान्य। शर्तों के साथ रखने के लिए वारंटी कार्ड या बिल जोड़ें।</p><p><a href="{{link}}">इसे अपने वारंटी वॉलेट में देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{title}} ನ ವಾರಂಟಿ ನಿಮ್ಮ ವಾಲೆಟ್‌ನಲ್ಲಿದೆ, {{date endsOn}} ರವರೆಗೆ ಮಾನ್ಯ. ಷರತ್ತುಗಳೊಂದಿಗೆ ಇಡಲು ವಾರಂಟಿ ಕಾರ್ಡ್ ಅಥವಾ ಬಿಲ್ ಸೇರಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಒಂದು ವಾರಂಟಿ ನಿಮ್ಮ ವಾಲೆಟ್‌ನಲ್ಲಿದೆ',
          body: '<p>{{title}} ನ ವಾರಂಟಿ ನಿಮ್ಮ ವಾಲೆಟ್‌ನಲ್ಲಿದೆ, {{date endsOn}} ರವರೆಗೆ ಮಾನ್ಯ. ಷರತ್ತುಗಳೊಂದಿಗೆ ಇಡಲು ವಾರಂಟಿ ಕಾರ್ಡ್ ಅಥವಾ ಬಿಲ್ ಸೇರಿಸಿ.</p><p><a href="{{link}}">ಇದನ್ನು ನಿಮ್ಮ ವಾರಂಟಿ ವಾಲೆಟ್‌ನಲ್ಲಿ ನೋಡಿ</a></p>',
        },
      },
    },
  },
  'aftersales.warranty.expiring': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{title}} की वारंटी {{date endsOn}} को खत्म हो रही है। अगर इसमें कोई खराबी है, तो उससे पहले सर्विस के लिए अनुरोध करें।',
        },
        email: {
          subject: '{{brand.name}}: एक वारंटी जल्द खत्म हो रही है',
          body: '<p>{{title}} की वारंटी {{date endsOn}} को खत्म हो रही है। अगर इसमें कोई खराबी है, तो उससे पहले सर्विस के लिए अनुरोध करें।</p><p><a href="{{link}}">इसे अपने वारंटी वॉलेट में देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{title}} ನ ವಾರಂಟಿ {{date endsOn}} ರಂದು ಮುಗಿಯುತ್ತದೆ. ಅದರಲ್ಲಿ ಏನಾದರೂ ದೋಷವಿದ್ದರೆ, ಅದಕ್ಕೂ ಮೊದಲು ಸರ್ವಿಸ್‌ಗಾಗಿ ವಿನಂತಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಒಂದು ವಾರಂಟಿ ಶೀಘ್ರದಲ್ಲೇ ಮುಗಿಯುತ್ತದೆ',
          body: '<p>{{title}} ನ ವಾರಂಟಿ {{date endsOn}} ರಂದು ಮುಗಿಯುತ್ತದೆ. ಅದರಲ್ಲಿ ಏನಾದರೂ ದೋಷವಿದ್ದರೆ, ಅದಕ್ಕೂ ಮೊದಲು ಸರ್ವಿಸ್‌ಗಾಗಿ ವಿನಂತಿಸಿ.</p><p><a href="{{link}}">ಇದನ್ನು ನಿಮ್ಮ ವಾರಂಟಿ ವಾಲೆಟ್‌ನಲ್ಲಿ ನೋಡಿ</a></p>',
        },
      },
    },
  },

  // Service requests and claims (warranties.md §6): the claim to the vendor or seller, the fix
  // to the customer.
  'aftersales.request.opened': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'एक ग्राहक ने {{title}} पर वारंटी क्लेम किया है। {{datetime respondBy}} तक जवाब दें।',
        },
        email: {
          subject: '{{brand.name}}: {{title}} पर वारंटी क्लेम',
          body: '<p>एक ग्राहक ने {{title}} पर वारंटी क्लेम किया है। {{datetime respondBy}} तक इसका जवाब दें।</p><p><a href="{{link}}">क्लेम देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಒಬ್ಬ ಗ್ರಾಹಕರು {{title}} ಮೇಲೆ ವಾರಂಟಿ ಕ್ಲೈಮ್ ಮಾಡಿದ್ದಾರೆ. {{datetime respondBy}} ರೊಳಗೆ ಉತ್ತರಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: {{title}} ಮೇಲೆ ವಾರಂಟಿ ಕ್ಲೈಮ್',
          body: '<p>ಒಬ್ಬ ಗ್ರಾಹಕರು {{title}} ಮೇಲೆ ವಾರಂಟಿ ಕ್ಲೈಮ್ ಮಾಡಿದ್ದಾರೆ. {{datetime respondBy}} ರೊಳಗೆ ಅದಕ್ಕೆ ಉತ್ತರಿಸಿ.</p><p><a href="{{link}}">ಕ್ಲೈಮ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'aftersales.request.done': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{title}} के लिए दोबारा विज़िट पूरी हो गई है। हमें बताएँ कि समस्या ठीक हुई या नहीं।',
        },
        email: {
          subject: '{{brand.name}}: क्या समस्या ठीक हो गई?',
          body: '<p>{{title}} के लिए दोबारा विज़िट पूरी हो गई है। ठीक होने की पुष्टि करें, या बताएँ कि यह ठीक नहीं हुआ, तो हम इसे फिर से खोलेंगे।</p><p><a href="{{link}}">अनुरोध देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{title}} ಗಾಗಿ ಮರುಭೇಟಿ ಮುಗಿದಿದೆ. ಸಮಸ್ಯೆ ಸರಿಯಾಗಿದೆಯೇ ಎಂದು ನಮಗೆ ತಿಳಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಸಮಸ್ಯೆ ಸರಿಯಾಗಿದೆಯೇ?',
          body: '<p>{{title}} ಗಾಗಿ ಮರುಭೇಟಿ ಮುಗಿದಿದೆ. ಸರಿಯಾಗಿದೆ ಎಂದು ದೃಢೀಕರಿಸಿ, ಅಥವಾ ಸರಿಯಾಗಿಲ್ಲ ಎಂದು ತಿಳಿಸಿ, ನಾವು ಅದನ್ನು ಮತ್ತೆ ತೆರೆಯುತ್ತೇವೆ.</p><p><a href="{{link}}">ವಿನಂತಿಯನ್ನು ನೋಡಿ</a></p>',
        },
      },
    },
  },

  // AMC plans, to the customer (amc-plans.md §6).
  'aftersales.amc.visit_due': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपके {{planName}} की विज़िट {{visitNo}} {{date dueOn}} को होनी है। अपनी सुविधा का समय चुनें।',
        },
        email: {
          subject: '{{brand.name}}: अपनी अगली विज़िट के लिए समय चुनें',
          body: '<p>आपके {{planName}} की विज़िट {{visitNo}} {{date dueOn}} को होनी है। अपनी सुविधा का समय चुनें।</p><p><a href="{{link}}">अपना प्लान देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ {{planName}} ನ ಭೇಟಿ {{visitNo}} {{date dueOn}} ರಂದು ಬಾಕಿ ಇದೆ. ನಿಮಗೆ ಅನುಕೂಲವಾದ ಸಮಯವನ್ನು ಆಯ್ಕೆಮಾಡಿ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಮುಂದಿನ ಭೇಟಿಗೆ ಸಮಯ ಆಯ್ಕೆಮಾಡಿ',
          body: '<p>ನಿಮ್ಮ {{planName}} ನ ಭೇಟಿ {{visitNo}} {{date dueOn}} ರಂದು ಬಾಕಿ ಇದೆ. ನಿಮಗೆ ಅನುಕೂಲವಾದ ಸಮಯವನ್ನು ಆಯ್ಕೆಮಾಡಿ.</p><p><a href="{{link}}">ನಿಮ್ಮ ಪ್ಲಾನ್ ನೋಡಿ</a></p>',
        },
      },
    },
  },
  'aftersales.amc.renewal_due': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपका {{planName}} {{date endsOn}} को खत्म हो रहा है। विज़िट जारी रखने के लिए इसे रिन्यू करें; कुछ भी अपने आप रिन्यू नहीं होता।',
        },
        email: {
          subject: '{{brand.name}}: आपका प्लान जल्द खत्म हो रहा है',
          body: '<p>आपका {{planName}} {{date endsOn}} को खत्म हो रहा है। विज़िट जारी रखने के लिए इसे रिन्यू करें; कुछ भी अपने आप रिन्यू नहीं होता।</p><p><a href="{{link}}">अपना प्लान देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ {{planName}} {{date endsOn}} ರಂದು ಮುಗಿಯುತ್ತದೆ. ಭೇಟಿಗಳನ್ನು ಮುಂದುವರಿಸಲು ಇದನ್ನು ನವೀಕರಿಸಿ; ಯಾವುದೂ ತಾನಾಗಿಯೇ ನವೀಕರಣಗೊಳ್ಳುವುದಿಲ್ಲ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಪ್ಲಾನ್ ಶೀಘ್ರದಲ್ಲೇ ಮುಗಿಯುತ್ತದೆ',
          body: '<p>ನಿಮ್ಮ {{planName}} {{date endsOn}} ರಂದು ಮುಗಿಯುತ್ತದೆ. ಭೇಟಿಗಳನ್ನು ಮುಂದುವರಿಸಲು ಇದನ್ನು ನವೀಕರಿಸಿ; ಯಾವುದೂ ತಾನಾಗಿಯೇ ನವೀಕರಣಗೊಳ್ಳುವುದಿಲ್ಲ.</p><p><a href="{{link}}">ನಿಮ್ಮ ಪ್ಲಾನ್ ನೋಡಿ</a></p>',
        },
      },
    },
  },
  'aftersales.amc.ended': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपका {{planName}} खत्म हो गया है। न ली गई {{visitsRefunded}} विज़िट के लिए {{money refund}} आपके भुगतान के तरीके में वापस भेजे जा रहे हैं।',
        },
        email: {
          subject: '{{brand.name}}: आपका प्लान खत्म हो गया है',
          body: '<p>आपका {{planName}} खत्म हो गया है। न ली गई {{visitsRefunded}} विज़िट के लिए {{money refund}} आपके भुगतान के तरीके में वापस भेजे जा रहे हैं।</p><p><a href="{{link}}">अपना प्लान देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ {{planName}} ಮುಗಿದಿದೆ. ಪಡೆಯದ {{visitsRefunded}} ಭೇಟಿಗಳಿಗಾಗಿ {{money refund}} ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಪ್ಲಾನ್ ಮುಗಿದಿದೆ',
          body: '<p>ನಿಮ್ಮ {{planName}} ಮುಗಿದಿದೆ. ಪಡೆಯದ {{visitsRefunded}} ಭೇಟಿಗಳಿಗಾಗಿ {{money refund}} ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತಿದೆ.</p><p><a href="{{link}}">ನಿಮ್ಮ ಪ್ಲಾನ್ ನೋಡಿ</a></p>',
        },
      },
    },
  },
  'aftersales.amc.cancelled': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपका {{planName}} रद्द कर दिया गया है। इस्तेमाल न हुई {{visitsRefunded}} विज़िट के लिए {{money refund}} आपके भुगतान के तरीके में वापस भेजे जा रहे हैं।',
        },
        email: {
          subject: '{{brand.name}}: आपका प्लान रद्द कर दिया गया है',
          body: '<p>आपका {{planName}} रद्द कर दिया गया है। इस्तेमाल न हुई {{visitsRefunded}} विज़िट के लिए {{money refund}} आपके भुगतान के तरीके में वापस भेजे जा रहे हैं।</p><p><a href="{{link}}">अपना प्लान देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ {{planName}} ರದ್ದಾಗಿದೆ. ಬಳಸದ {{visitsRefunded}} ಭೇಟಿಗಳಿಗಾಗಿ {{money refund}} ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಪ್ಲಾನ್ ರದ್ದಾಗಿದೆ',
          body: '<p>ನಿಮ್ಮ {{planName}} ರದ್ದಾಗಿದೆ. ಬಳಸದ {{visitsRefunded}} ಭೇಟಿಗಳಿಗಾಗಿ {{money refund}} ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತಿದೆ.</p><p><a href="{{link}}">ನಿಮ್ಮ ಪ್ಲಾನ್ ನೋಡಿ</a></p>',
        },
      },
    },
  },

  // The daily digest of construction updates, to the customer (project-home.md §5).
  'project.daily_digest': {
    hi: {
      category: 'transactional',
      channels: {
        whatsapp: {
          body: 'आज आपके प्रोजेक्ट पर: आपके ठेकेदार से {{updateCount}} अपडेट, लगभग {{progressPct}}% काम पूरा। फ़ोटो और नोट्स देखें: {{link}}',
        },
        push: {
          title: '{{brand.name}}',
          body: 'आज आपके प्रोजेक्ट पर: {{updateCount}} अपडेट, लगभग {{progressPct}}% काम पूरा।',
        },
        email: {
          subject: '{{brand.name}}: आज आपके प्रोजेक्ट पर',
          body: '<p>आपके ठेकेदार ने आज {{updateCount}} अपडेट भेजे। काम लगभग {{progressPct}}% पूरा हो गया है।</p><p><a href="{{link}}">फ़ोटो और नोट्स देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        whatsapp: {
          body: 'ಇಂದು ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ನಲ್ಲಿ: ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರಿಂದ {{updateCount}} ಅಪ್‌ಡೇಟ್, ಸುಮಾರು {{progressPct}}% ಕೆಲಸ ಮುಗಿದಿದೆ. ಫೋಟೋಗಳು ಮತ್ತು ಟಿಪ್ಪಣಿಗಳನ್ನು ನೋಡಿ: {{link}}',
        },
        push: {
          title: '{{brand.name}}',
          body: 'ಇಂದು ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ನಲ್ಲಿ: {{updateCount}} ಅಪ್‌ಡೇಟ್, ಸುಮಾರು {{progressPct}}% ಕೆಲಸ ಮುಗಿದಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಇಂದು ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ನಲ್ಲಿ',
          body: '<p>ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ಇಂದು {{updateCount}} ಅಪ್‌ಡೇಟ್ ಕಳುಹಿಸಿದ್ದಾರೆ. ಕೆಲಸ ಸುಮಾರು {{progressPct}}% ಮುಗಿದಿದೆ.</p><p><a href="{{link}}">ಫೋಟೋಗಳು ಮತ್ತು ಟಿಪ್ಪಣಿಗಳನ್ನು ನೋಡಿ</a></p>',
        },
      },
    },
  },

  // Quick jobs and installations (quick-jobs.md §6, installation.md §5).
  'job.booked': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{datetime startsAt}} का आपका काम बुक हो गया है और भुगतान हो गया है। काम पूरा होने तक भुगतान सुरक्षित रखा जाता है। हम आपके प्रोफ़ेशनल की पुष्टि कर रहे हैं और आपको बताएँगे कि कौन आ रहा है।',
        },
        email: {
          subject: '{{brand.name}}: काम बुक हो गया',
          body: '<p>{{datetime startsAt}} का आपका काम बुक हो गया है और भुगतान हो गया है। काम पूरा होने तक भुगतान सुरक्षित रखा जाता है। हम आपके प्रोफ़ेशनल की पुष्टि कर रहे हैं और आपको बताएँगे कि कौन आ रहा है।</p><p><a href="{{link}}">काम देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{datetime startsAt}} ರ ನಿಮ್ಮ ಕೆಲಸ ಬುಕ್ ಆಗಿದೆ ಮತ್ತು ಪಾವತಿಯಾಗಿದೆ. ಕೆಲಸ ಮುಗಿಯುವವರೆಗೆ ಪಾವತಿಯನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ಇಡಲಾಗುತ್ತದೆ. ನಾವು ನಿಮ್ಮ ವೃತ್ತಿಪರರನ್ನು ದೃಢೀಕರಿಸುತ್ತಿದ್ದೇವೆ ಮತ್ತು ಯಾರು ಬರುತ್ತಿದ್ದಾರೆ ಎಂದು ತಿಳಿಸುತ್ತೇವೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಕೆಲಸ ಬುಕ್ ಆಗಿದೆ',
          body: '<p>{{datetime startsAt}} ರ ನಿಮ್ಮ ಕೆಲಸ ಬುಕ್ ಆಗಿದೆ ಮತ್ತು ಪಾವತಿಯಾಗಿದೆ. ಕೆಲಸ ಮುಗಿಯುವವರೆಗೆ ಪಾವತಿಯನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ಇಡಲಾಗುತ್ತದೆ. ನಾವು ನಿಮ್ಮ ವೃತ್ತಿಪರರನ್ನು ದೃಢೀಕರಿಸುತ್ತಿದ್ದೇವೆ ಮತ್ತು ಯಾರು ಬರುತ್ತಿದ್ದಾರೆ ಎಂದು ತಿಳಿಸುತ್ತೇವೆ.</p><p><a href="{{link}}">ಕೆಲಸವನ್ನು ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'job.assigned': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{datetime startsAt}} का एक नया काम आपका इंतज़ार कर रहा है। ऐप में इसे स्वीकार करें या मना करें।',
        },
        email: {
          subject: '{{brand.name}}: आपके लिए नया काम',
          body: '<p>{{datetime startsAt}} का एक नया काम आपका इंतज़ार कर रहा है। ऐप में इसे स्वीकार करें या मना करें।</p><p><a href="{{link}}">काम देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{datetime startsAt}} ರ ಹೊಸ ಕೆಲಸವೊಂದು ನಿಮಗಾಗಿ ಕಾಯುತ್ತಿದೆ. ಆ್ಯಪ್‌ನಲ್ಲಿ ಅದನ್ನು ಸ್ವೀಕರಿಸಿ ಅಥವಾ ನಿರಾಕರಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮಗಾಗಿ ಹೊಸ ಕೆಲಸ',
          body: '<p>{{datetime startsAt}} ರ ಹೊಸ ಕೆಲಸವೊಂದು ನಿಮಗಾಗಿ ಕಾಯುತ್ತಿದೆ. ಆ್ಯಪ್‌ನಲ್ಲಿ ಅದನ್ನು ಸ್ವೀಕರಿಸಿ ಅಥವಾ ನಿರಾಕರಿಸಿ.</p><p><a href="{{link}}">ಕೆಲಸವನ್ನು ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'job.accepted': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{datetime startsAt}} के लिए आपके प्रोफ़ेशनल की पुष्टि हो गई है।',
        },
        email: {
          subject: '{{brand.name}}: आपके प्रोफ़ेशनल की पुष्टि हो गई है',
          body: '<p>{{datetime startsAt}} के लिए आपके प्रोफ़ेशनल की पुष्टि हो गई है।</p><p><a href="{{link}}">काम देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{datetime startsAt}} ಕ್ಕೆ ನಿಮ್ಮ ವೃತ್ತಿಪರರು ದೃಢಪಟ್ಟಿದ್ದಾರೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ವೃತ್ತಿಪರರು ದೃಢಪಟ್ಟಿದ್ದಾರೆ',
          body: '<p>{{datetime startsAt}} ಕ್ಕೆ ನಿಮ್ಮ ವೃತ್ತಿಪರರು ದೃಢಪಟ್ಟಿದ್ದಾರೆ.</p><p><a href="{{link}}">ಕೆಲಸವನ್ನು ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'job.completed': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपके प्रोफ़ेशनल ने काम पूरा होने का निशान लगाया है। {{datetime autoReleaseAt}} से पहले काम जाँचें और मंज़ूर करें, या समस्या बताएँ; उसके बाद भुगतान अपने आप उन्हें चला जाएगा।',
        },
        email: {
          subject: '{{brand.name}}: आपका काम मंज़ूरी के लिए तैयार है',
          body: '<p>आपके प्रोफ़ेशनल ने काम पूरा होने का निशान लगाया है। {{datetime autoReleaseAt}} से पहले काम जाँचें और मंज़ूर करें, या समस्या बताएँ; उसके बाद भुगतान अपने आप उन्हें चला जाएगा।</p><p><a href="{{link}}">काम देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ವೃತ್ತಿಪರರು ಕೆಲಸ ಮುಗಿದಿದೆ ಎಂದು ಗುರುತಿಸಿದ್ದಾರೆ. {{datetime autoReleaseAt}} ಕ್ಕಿಂತ ಮೊದಲು ಕೆಲಸವನ್ನು ಪರಿಶೀಲಿಸಿ ಅನುಮೋದಿಸಿ, ಅಥವಾ ಸಮಸ್ಯೆಯನ್ನು ತಿಳಿಸಿ; ಅದರ ನಂತರ ಪಾವತಿ ತಾನಾಗಿಯೇ ಅವರಿಗೆ ಹೋಗುತ್ತದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಕೆಲಸ ಅನುಮೋದನೆಗೆ ಸಿದ್ಧವಾಗಿದೆ',
          body: '<p>ನಿಮ್ಮ ವೃತ್ತಿಪರರು ಕೆಲಸ ಮುಗಿದಿದೆ ಎಂದು ಗುರುತಿಸಿದ್ದಾರೆ. {{datetime autoReleaseAt}} ಕ್ಕಿಂತ ಮೊದಲು ಕೆಲಸವನ್ನು ಪರಿಶೀಲಿಸಿ ಅನುಮೋದಿಸಿ, ಅಥವಾ ಸಮಸ್ಯೆಯನ್ನು ತಿಳಿಸಿ; ಅದರ ನಂತರ ಪಾವತಿ ತಾನಾಗಿಯೇ ಅವರಿಗೆ ಹೋಗುತ್ತದೆ.</p><p><a href="{{link}}">ಕೆಲಸವನ್ನು ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'job.review': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपका काम पूरा हो गया है और आपके प्रोफ़ेशनल को भुगतान कर दिया गया है। काम कैसा रहा? एक छोटी समीक्षा दूसरे ग्राहकों को चुनने में मदद करती है।',
        },
        email: {
          subject: '{{brand.name}}: आपका काम कैसा रहा?',
          body: '<p>आपका काम पूरा हो गया है और आपके प्रोफ़ेशनल को भुगतान कर दिया गया है। काम कैसा रहा? एक छोटी समीक्षा दूसरे ग्राहकों को चुनने में मदद करती है।</p><p><a href="{{link}}">समीक्षा लिखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಕೆಲಸ ಮುಗಿದಿದೆ ಮತ್ತು ನಿಮ್ಮ ವೃತ್ತಿಪರರಿಗೆ ಪಾವತಿ ಮಾಡಲಾಗಿದೆ. ಕೆಲಸ ಹೇಗಿತ್ತು? ಒಂದು ಚಿಕ್ಕ ವಿಮರ್ಶೆ ಇತರ ಗ್ರಾಹಕರಿಗೆ ಆಯ್ಕೆ ಮಾಡಲು ಸಹಾಯ ಮಾಡುತ್ತದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಕೆಲಸ ಹೇಗಿತ್ತು?',
          body: '<p>ನಿಮ್ಮ ಕೆಲಸ ಮುಗಿದಿದೆ ಮತ್ತು ನಿಮ್ಮ ವೃತ್ತಿಪರರಿಗೆ ಪಾವತಿ ಮಾಡಲಾಗಿದೆ. ಕೆಲಸ ಹೇಗಿತ್ತು? ಒಂದು ಚಿಕ್ಕ ವಿಮರ್ಶೆ ಇತರ ಗ್ರಾಹಕರಿಗೆ ಆಯ್ಕೆ ಮಾಡಲು ಸಹಾಯ ಮಾಡುತ್ತದೆ.</p><p><a href="{{link}}">ವಿಮರ್ಶೆ ಬರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'job.cancelled': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{datetime startsAt}} का आपका काम रद्द कर दिया गया है। आपने जो भी भुगतान किया है, वह उसी जगह वापस जाएगा जहाँ से आया था।',
        },
        email: {
          subject: '{{brand.name}}: काम रद्द हो गया',
          body: '<p>{{datetime startsAt}} का आपका काम रद्द कर दिया गया है। आपने जो भी भुगतान किया है, वह उसी जगह वापस जाएगा जहाँ से आया था।</p><p><a href="{{link}}">काम देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{datetime startsAt}} ರ ನಿಮ್ಮ ಕೆಲಸ ರದ್ದಾಗಿದೆ. ನೀವು ಪಾವತಿಸಿದ ಹಣವೆಲ್ಲಾ ಅದು ಬಂದ ಮೂಲಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಕೆಲಸ ರದ್ದಾಗಿದೆ',
          body: '<p>{{datetime startsAt}} ರ ನಿಮ್ಮ ಕೆಲಸ ರದ್ದಾಗಿದೆ. ನೀವು ಪಾವತಿಸಿದ ಹಣವೆಲ್ಲಾ ಅದು ಬಂದ ಮೂಲಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತದೆ.</p><p><a href="{{link}}">ಕೆಲಸವನ್ನು ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'job.installation_schedulable': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपका सामान डिलीवर हो गया है। इंस्टॉलेशन के लिए समय चुनें, हम एक सत्यापित प्रोफ़ेशनल की पुष्टि करेंगे।',
        },
        email: {
          subject: '{{brand.name}}: अपने इंस्टॉलेशन के लिए समय चुनें',
          body: '<p>आपका सामान डिलीवर हो गया है। इंस्टॉलेशन के लिए समय चुनें, हम एक सत्यापित प्रोफ़ेशनल की पुष्टि करेंगे।</p><p><a href="{{link}}">समय चुनें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಸರಕುಗಳು ಡೆಲಿವರಿ ಆಗಿವೆ. ಇನ್‌ಸ್ಟಾಲೇಶನ್‌ಗೆ ಸಮಯ ಆಯ್ಕೆಮಾಡಿ, ನಾವು ಪರಿಶೀಲಿತ ವೃತ್ತಿಪರರನ್ನು ದೃಢೀಕರಿಸುತ್ತೇವೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಇನ್‌ಸ್ಟಾಲೇಶನ್‌ಗೆ ಸಮಯ ಆಯ್ಕೆಮಾಡಿ',
          body: '<p>ನಿಮ್ಮ ಸರಕುಗಳು ಡೆಲಿವರಿ ಆಗಿವೆ. ಇನ್‌ಸ್ಟಾಲೇಶನ್‌ಗೆ ಸಮಯ ಆಯ್ಕೆಮಾಡಿ, ನಾವು ಪರಿಶೀಲಿತ ವೃತ್ತಿಪರರನ್ನು ದೃಢೀಕರಿಸುತ್ತೇವೆ.</p><p><a href="{{link}}">ಸಮಯ ಆಯ್ಕೆಮಾಡಿ</a></p>',
        },
      },
    },
  },
  'job.installation_cancelled': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपका इंस्टॉलेशन रद्द कर दिया गया है। इसके लिए आपने जो भी भुगतान किया है, वह उसी जगह वापस जाएगा जहाँ से आया था।',
        },
        email: {
          subject: '{{brand.name}}: इंस्टॉलेशन रद्द हो गया',
          body: '<p>आपका इंस्टॉलेशन रद्द कर दिया गया है। इसके लिए आपने जो भी भुगतान किया है, वह उसी जगह वापस जाएगा जहाँ से आया था।</p><p><a href="{{link}}">काम देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಇನ್‌ಸ್ಟಾಲೇಶನ್ ರದ್ದಾಗಿದೆ. ಅದಕ್ಕಾಗಿ ನೀವು ಪಾವತಿಸಿದ ಹಣವೆಲ್ಲಾ ಅದು ಬಂದ ಮೂಲಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಇನ್‌ಸ್ಟಾಲೇಶನ್ ರದ್ದಾಗಿದೆ',
          body: '<p>ನಿಮ್ಮ ಇನ್‌ಸ್ಟಾಲೇಶನ್ ರದ್ದಾಗಿದೆ. ಅದಕ್ಕಾಗಿ ನೀವು ಪಾವತಿಸಿದ ಹಣವೆಲ್ಲಾ ಅದು ಬಂದ ಮೂಲಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತದೆ.</p><p><a href="{{link}}">ಕೆಲಸವನ್ನು ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'job.cancelled_vendor': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{datetime startsAt}} का काम रद्द कर दिया गया है। आपका कैलेंडर फिर से खाली है।',
        },
        email: {
          subject: '{{brand.name}}: काम रद्द हो गया',
          body: '<p>{{datetime startsAt}} का काम रद्द कर दिया गया है। आपका कैलेंडर फिर से खाली है।</p><p><a href="{{link}}">काम देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{datetime startsAt}} ರ ಕೆಲಸ ರದ್ದಾಗಿದೆ. ನಿಮ್ಮ ಕ್ಯಾಲೆಂಡರ್ ಮತ್ತೆ ಖಾಲಿಯಾಗಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಕೆಲಸ ರದ್ದಾಗಿದೆ',
          body: '<p>{{datetime startsAt}} ರ ಕೆಲಸ ರದ್ದಾಗಿದೆ. ನಿಮ್ಮ ಕ್ಯಾಲೆಂಡರ್ ಮತ್ತೆ ಖಾಲಿಯಾಗಿದೆ.</p><p><a href="{{link}}">ಕೆಲಸವನ್ನು ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },

  // Materials orders, to the customer and the seller (materials-orders.md §6).
  'materials.order_received': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'एक भुगतान किया हुआ मटीरियल ऑर्डर आपका इंतज़ार कर रहा है। डिलीवरी की तारीख के साथ इसकी पुष्टि करें, या इसे मना करें।',
        },
        email: {
          subject: '{{brand.name}}: पुष्टि के लिए नया मटीरियल ऑर्डर',
          body: '<p>एक भुगतान किया हुआ मटीरियल ऑर्डर आपका इंतज़ार कर रहा है। डिलीवरी की तारीख के साथ इसकी पुष्टि करें, या इसे मना करें।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಪಾವತಿಯಾದ ಸಾಮಗ್ರಿ ಆರ್ಡರ್ ಒಂದು ನಿಮಗಾಗಿ ಕಾಯುತ್ತಿದೆ. ಡೆಲಿವರಿ ದಿನಾಂಕದೊಂದಿಗೆ ಅದನ್ನು ದೃಢೀಕರಿಸಿ, ಅಥವಾ ನಿರಾಕರಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ದೃಢೀಕರಿಸಲು ಹೊಸ ಸಾಮಗ್ರಿ ಆರ್ಡರ್',
          body: '<p>ಪಾವತಿಯಾದ ಸಾಮಗ್ರಿ ಆರ್ಡರ್ ಒಂದು ನಿಮಗಾಗಿ ಕಾಯುತ್ತಿದೆ. ಡೆಲಿವರಿ ದಿನಾಂಕದೊಂದಿಗೆ ಅದನ್ನು ದೃಢೀಕರಿಸಿ, ಅಥವಾ ನಿರಾಕರಿಸಿ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'materials.order_confirmed': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'विक्रेता ने {{date promisedDate}} को डिलीवरी के लिए आपके मटीरियल ऑर्डर की पुष्टि कर दी है।',
        },
        email: {
          subject: '{{brand.name}}: आपके मटीरियल ऑर्डर की पुष्टि हो गई है',
          body: '<p>विक्रेता ने {{date promisedDate}} को डिलीवरी के लिए आपके मटीरियल ऑर्डर की पुष्टि कर दी है।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಮಾರಾಟಗಾರರು {{date promisedDate}} ರಂದು ಡೆಲಿವರಿಗಾಗಿ ನಿಮ್ಮ ಸಾಮಗ್ರಿ ಆರ್ಡರ್ ಅನ್ನು ದೃಢೀಕರಿಸಿದ್ದಾರೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಸಾಮಗ್ರಿ ಆರ್ಡರ್ ದೃಢಪಟ್ಟಿದೆ',
          body: '<p>ಮಾರಾಟಗಾರರು {{date promisedDate}} ರಂದು ಡೆಲಿವರಿಗಾಗಿ ನಿಮ್ಮ ಸಾಮಗ್ರಿ ಆರ್ಡರ್ ಅನ್ನು ದೃಢೀಕರಿಸಿದ್ದಾರೆ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'materials.order_dispatched': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपका मटीरियल ऑर्डर विक्रेता के पास से निकल चुका है और आपकी साइट की ओर आ रहा है।',
        },
        email: {
          subject: '{{brand.name}}: आपका मटीरियल रास्ते में है',
          body: '<p>आपका मटीरियल ऑर्डर विक्रेता के पास से निकल चुका है और आपकी साइट की ओर आ रहा है।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಸಾಮಗ್ರಿ ಆರ್ಡರ್ ಮಾರಾಟಗಾರರಿಂದ ಹೊರಟಿದೆ ಮತ್ತು ನಿಮ್ಮ ಸೈಟ್‌ಗೆ ಬರುತ್ತಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಸಾಮಗ್ರಿಗಳು ದಾರಿಯಲ್ಲಿವೆ',
          body: '<p>ನಿಮ್ಮ ಸಾಮಗ್ರಿ ಆರ್ಡರ್ ಮಾರಾಟಗಾರರಿಂದ ಹೊರಟಿದೆ ಮತ್ತು ನಿಮ್ಮ ಸೈಟ್‌ಗೆ ಬರುತ್ತಿದೆ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'materials.order_delivered': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपका मटीरियल ऑर्डर डिलीवर हो गया है। अगर कुछ खराब या कम पहुँचा है, तो {{datetime claimBy}} से पहले हमें बताएँ।',
        },
        email: {
          subject: '{{brand.name}}: आपका मटीरियल डिलीवर हो गया',
          body: '<p>आपका मटीरियल ऑर्डर डिलीवर हो गया है। अगर कुछ खराब या कम पहुँचा है, तो {{datetime claimBy}} से पहले हमें बताएँ।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಸಾಮಗ್ರಿ ಆರ್ಡರ್ ಡೆಲಿವರಿ ಆಗಿದೆ. ಏನಾದರೂ ಹಾನಿಗೊಂಡು ಅಥವಾ ಕಡಿಮೆ ಬಂದಿದ್ದರೆ, {{datetime claimBy}} ಕ್ಕಿಂತ ಮೊದಲು ನಮಗೆ ತಿಳಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಸಾಮಗ್ರಿಗಳು ಡೆಲಿವರಿ ಆಗಿವೆ',
          body: '<p>ನಿಮ್ಮ ಸಾಮಗ್ರಿ ಆರ್ಡರ್ ಡೆಲಿವರಿ ಆಗಿದೆ. ಏನಾದರೂ ಹಾನಿಗೊಂಡು ಅಥವಾ ಕಡಿಮೆ ಬಂದಿದ್ದರೆ, {{datetime claimBy}} ಕ್ಕಿಂತ ಮೊದಲು ನಮಗೆ ತಿಳಿಸಿ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'materials.claim_raised': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ग्राहक ने एक डिलीवरी में नुकसान की सूचना दी है। हम इस बारे में आपसे संपर्क करेंगे।',
        },
        email: {
          subject: '{{brand.name}}: आपकी डिलीवरी पर एक क्लेम',
          body: '<p>ग्राहक ने एक डिलीवरी में नुकसान की सूचना दी है। हम इस बारे में आपसे संपर्क करेंगे।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಗ್ರಾಹಕರು ಒಂದು ಡೆಲಿವರಿಯಲ್ಲಿ ಹಾನಿಯನ್ನು ವರದಿ ಮಾಡಿದ್ದಾರೆ. ಈ ಬಗ್ಗೆ ನಾವು ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸುತ್ತೇವೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಡೆಲಿವರಿಯ ಮೇಲೆ ಒಂದು ಕ್ಲೈಮ್',
          body: '<p>ಗ್ರಾಹಕರು ಒಂದು ಡೆಲಿವರಿಯಲ್ಲಿ ಹಾನಿಯನ್ನು ವರದಿ ಮಾಡಿದ್ದಾರೆ. ಈ ಬಗ್ಗೆ ನಾವು ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸುತ್ತೇವೆ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'materials.claim_resolved': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'एक मटीरियल ऑर्डर पर क्लेम का फ़ैसला हो गया है। नतीजा देखने के लिए ऑर्डर खोलें।',
        },
        email: {
          subject: '{{brand.name}}: आपके क्लेम पर फ़ैसला हो गया',
          body: '<p>एक मटीरियल ऑर्डर पर क्लेम का फ़ैसला हो गया है। नतीजा देखने के लिए ऑर्डर खोलें।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಸಾಮಗ್ರಿ ಆರ್ಡರ್ ಒಂದರ ಮೇಲಿನ ಕ್ಲೈಮ್ ಬಗ್ಗೆ ತೀರ್ಮಾನವಾಗಿದೆ. ಫಲಿತಾಂಶ ನೋಡಲು ಆರ್ಡರ್ ತೆರೆಯಿರಿ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಕ್ಲೈಮ್ ಬಗ್ಗೆ ತೀರ್ಮಾನವಾಗಿದೆ',
          body: '<p>ಸಾಮಗ್ರಿ ಆರ್ಡರ್ ಒಂದರ ಮೇಲಿನ ಕ್ಲೈಮ್ ಬಗ್ಗೆ ತೀರ್ಮಾನವಾಗಿದೆ. ಫಲಿತಾಂಶ ನೋಡಲು ಆರ್ಡರ್ ತೆರೆಯಿರಿ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'materials.order_released': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'रिटर्न अवधि के बाद आपके डिलीवर हुए मटीरियल ऑर्डर का भुगतान आपको जारी कर दिया गया है।',
        },
        email: {
          subject: '{{brand.name}}: आपके ऑर्डर का भुगतान जारी हो गया',
          body: '<p>रिटर्न अवधि के बाद आपके डिलीवर हुए मटीरियल ऑर्डर का भुगतान आपको जारी कर दिया गया है।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ರಿಟರ್ನ್ ಅವಧಿಯ ನಂತರ ನಿಮ್ಮ ಡೆಲಿವರಿಯಾದ ಸಾಮಗ್ರಿ ಆರ್ಡರ್‌ನ ಪಾವತಿಯನ್ನು ನಿಮಗೆ ಬಿಡುಗಡೆ ಮಾಡಲಾಗಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಪಾವತಿ ಬಿಡುಗಡೆಯಾಗಿದೆ',
          body: '<p>ರಿಟರ್ನ್ ಅವಧಿಯ ನಂತರ ನಿಮ್ಮ ಡೆಲಿವರಿಯಾದ ಸಾಮಗ್ರಿ ಆರ್ಡರ್‌ನ ಪಾವತಿಯನ್ನು ನಿಮಗೆ ಬಿಡುಗಡೆ ಮಾಡಲಾಗಿದೆ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'materials.order_cancelled': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'एक मटीरियल ऑर्डर रद्द कर दिया गया है। कोई भी भुगतान उसके स्रोत पर वापस कर दिया जाएगा।',
        },
        email: {
          subject: '{{brand.name}}: मटीरियल ऑर्डर रद्द हो गया',
          body: '<p>एक मटीरियल ऑर्डर रद्द कर दिया गया है। कोई भी भुगतान उसके स्रोत पर वापस कर दिया जाएगा।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಸಾಮಗ್ರಿ ಆರ್ಡರ್ ಒಂದು ರದ್ದಾಗಿದೆ. ಯಾವುದೇ ಪಾವತಿಯನ್ನು ಅದರ ಮೂಲಕ್ಕೆ ಮರುಪಾವತಿಸಲಾಗುತ್ತದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಸಾಮಗ್ರಿ ಆರ್ಡರ್ ರದ್ದಾಗಿದೆ',
          body: '<p>ಸಾಮಗ್ರಿ ಆರ್ಡರ್ ಒಂದು ರದ್ದಾಗಿದೆ. ಯಾವುದೇ ಪಾವತಿಯನ್ನು ಅದರ ಮೂಲಕ್ಕೆ ಮರುಪಾವತಿಸಲಾಗುತ್ತದೆ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },

  // The marketplace, to the customer and the seller (marketplace-orders.md §5, rfqs.md §5,
  // trade-extras.md §6).
  'marketplace.rfq_bid': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'एक विक्रेता ने आपके कोटेशन अनुरोध पर बोली लगाई है। बोलियों की तुलना करें और जो आप चुनें, उन्हें ऑर्डर करें।',
        },
        email: {
          subject: '{{brand.name}}: आपके अनुरोध पर एक विक्रेता ने बोली लगाई',
          body: '<p>एक विक्रेता ने आपके कोटेशन अनुरोध पर बोली लगाई है। बोलियों की तुलना करें और जो आप चुनें, उन्हें ऑर्डर करें।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಕೊಟೇಶನ್ ವಿನಂತಿಗೆ ಮಾರಾಟಗಾರರೊಬ್ಬರು ಬಿಡ್ ಮಾಡಿದ್ದಾರೆ. ಬಿಡ್‌ಗಳನ್ನು ಹೋಲಿಸಿ ಮತ್ತು ನೀವು ಆಯ್ಕೆ ಮಾಡಿದವುಗಳನ್ನು ಆರ್ಡರ್ ಮಾಡಿ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ವಿನಂತಿಗೆ ಮಾರಾಟಗಾರರೊಬ್ಬರು ಬಿಡ್ ಮಾಡಿದ್ದಾರೆ',
          body: '<p>ನಿಮ್ಮ ಕೊಟೇಶನ್ ವಿನಂತಿಗೆ ಮಾರಾಟಗಾರರೊಬ್ಬರು ಬಿಡ್ ಮಾಡಿದ್ದಾರೆ. ಬಿಡ್‌ಗಳನ್ನು ಹೋಲಿಸಿ ಮತ್ತು ನೀವು ಆಯ್ಕೆ ಮಾಡಿದವುಗಳನ್ನು ಆರ್ಡರ್ ಮಾಡಿ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.order_placed': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{money amount}} का आपका ऑर्डर भुगतान के साथ दे दिया गया है। हर विक्रेता अपना हिस्सा स्वीकार करेगा, और जैसे-जैसे यह आगे बढ़ेगा, हम आपको बताएँगे।',
        },
        email: {
          subject: '{{brand.name}}: आपका ऑर्डर दे दिया गया है',
          body: '<p>{{money amount}} का आपका ऑर्डर भुगतान के साथ दे दिया गया है। हर विक्रेता अपना हिस्सा स्वीकार करेगा, और जैसे-जैसे यह आगे बढ़ेगा, हम आपको बताएँगे।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{money amount}} ಮೊತ್ತದ ನಿಮ್ಮ ಆರ್ಡರ್ ಪಾವತಿಯಾಗಿದೆ ಮತ್ತು ಮಾಡಲಾಗಿದೆ. ಪ್ರತಿ ಮಾರಾಟಗಾರರು ತಮ್ಮ ಭಾಗವನ್ನು ಸ್ವೀಕರಿಸುತ್ತಾರೆ, ಮತ್ತು ಅದು ಮುಂದುವರಿದಂತೆ ನಾವು ನಿಮಗೆ ತಿಳಿಸುತ್ತೇವೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಆರ್ಡರ್ ಮಾಡಲಾಗಿದೆ',
          body: '<p>{{money amount}} ಮೊತ್ತದ ನಿಮ್ಮ ಆರ್ಡರ್ ಪಾವತಿಯಾಗಿದೆ ಮತ್ತು ಮಾಡಲಾಗಿದೆ. ಪ್ರತಿ ಮಾರಾಟಗಾರರು ತಮ್ಮ ಭಾಗವನ್ನು ಸ್ವೀಕರಿಸುತ್ತಾರೆ, ಮತ್ತು ಅದು ಮುಂದುವರಿದಂತೆ ನಾವು ನಿಮಗೆ ತಿಳಿಸುತ್ತೇವೆ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.order_received': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'एक भुगतान किया हुआ ऑर्डर आपका इंतज़ार कर रहा है। इसे {{datetime acceptBy}} तक स्वीकार करें; उसके बाद यह रद्द हो जाएगा और पैसा वापस कर दिया जाएगा।',
        },
        email: {
          subject: '{{brand.name}}: स्वीकार करने के लिए नया ऑर्डर',
          body: '<p>एक भुगतान किया हुआ ऑर्डर आपका इंतज़ार कर रहा है। इसे {{datetime acceptBy}} तक स्वीकार करें; उसके बाद यह रद्द हो जाएगा और पैसा वापस कर दिया जाएगा।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಪಾವತಿಯಾದ ಆರ್ಡರ್ ಒಂದು ನಿಮಗಾಗಿ ಕಾಯುತ್ತಿದೆ. {{datetime acceptBy}} ರೊಳಗೆ ಅದನ್ನು ಸ್ವೀಕರಿಸಿ; ಅದರ ನಂತರ ಅದು ರದ್ದಾಗುತ್ತದೆ ಮತ್ತು ಹಣ ಮರುಪಾವತಿಯಾಗುತ್ತದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಸ್ವೀಕರಿಸಲು ಹೊಸ ಆರ್ಡರ್',
          body: '<p>ಪಾವತಿಯಾದ ಆರ್ಡರ್ ಒಂದು ನಿಮಗಾಗಿ ಕಾಯುತ್ತಿದೆ. {{datetime acceptBy}} ರೊಳಗೆ ಅದನ್ನು ಸ್ವೀಕರಿಸಿ; ಅದರ ನಂತರ ಅದು ರದ್ದಾಗುತ್ತದೆ ಮತ್ತು ಹಣ ಮರುಪಾವತಿಯಾಗುತ್ತದೆ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.order_accepted': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'विक्रेता ने आपके ऑर्डर का अपना हिस्सा स्वीकार कर लिया है। यह {{date promisedDate}} तक आप तक पहुँच जाना चाहिए।',
        },
        email: {
          subject: '{{brand.name}}: विक्रेता ने आपका ऑर्डर स्वीकार कर लिया',
          body: '<p>विक्रेता ने आपके ऑर्डर का अपना हिस्सा स्वीकार कर लिया है। यह {{date promisedDate}} तक आप तक पहुँच जाना चाहिए।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಮಾರಾಟಗಾರರು ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ತಮ್ಮ ಭಾಗವನ್ನು ಸ್ವೀಕರಿಸಿದ್ದಾರೆ. ಅದು {{date promisedDate}} ರೊಳಗೆ ನಿಮಗೆ ತಲುಪಬೇಕು.',
        },
        email: {
          subject: '{{brand.name}}: ಮಾರಾಟಗಾರರು ನಿಮ್ಮ ಆರ್ಡರ್ ಸ್ವೀಕರಿಸಿದ್ದಾರೆ',
          body: '<p>ಮಾರಾಟಗಾರರು ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ತಮ್ಮ ಭಾಗವನ್ನು ಸ್ವೀಕರಿಸಿದ್ದಾರೆ. ಅದು {{date promisedDate}} ರೊಳಗೆ ನಿಮಗೆ ತಲುಪಬೇಕು.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.order_dispatched': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपके ऑर्डर का एक हिस्सा विक्रेता के पास से निकल चुका है और आपकी साइट की ओर आ रहा है।',
        },
        email: {
          subject: '{{brand.name}}: आपका सामान रास्ते में है',
          body: '<p>आपके ऑर्डर का एक हिस्सा विक्रेता के पास से निकल चुका है और आपकी साइट की ओर आ रहा है।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಒಂದು ಭಾಗ ಮಾರಾಟಗಾರರಿಂದ ಹೊರಟಿದೆ ಮತ್ತು ನಿಮ್ಮ ಸೈಟ್‌ಗೆ ಬರುತ್ತಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಸರಕುಗಳು ದಾರಿಯಲ್ಲಿವೆ',
          body: '<p>ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಒಂದು ಭಾಗ ಮಾರಾಟಗಾರರಿಂದ ಹೊರಟಿದೆ ಮತ್ತು ನಿಮ್ಮ ಸೈಟ್‌ಗೆ ಬರುತ್ತಿದೆ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.order_delivered': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपके ऑर्डर का एक हिस्सा डिलीवर हो गया है। नुकसान या कमी की सूचना {{datetime claimBy}} से पहले दें, या सामान {{datetime returnBy}} से पहले लौटाएँ।',
        },
        email: {
          subject: '{{brand.name}}: आपका सामान डिलीवर हो गया',
          body: '<p>आपके ऑर्डर का एक हिस्सा डिलीवर हो गया है। नुकसान या कमी की सूचना {{datetime claimBy}} से पहले दें, या सामान {{datetime returnBy}} से पहले लौटाएँ।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಒಂದು ಭಾಗ ಡೆಲಿವರಿ ಆಗಿದೆ. ಹಾನಿ ಅಥವಾ ಕೊರತೆಯನ್ನು {{datetime claimBy}} ಕ್ಕಿಂತ ಮೊದಲು ವರದಿ ಮಾಡಿ, ಅಥವಾ ಸರಕುಗಳನ್ನು {{datetime returnBy}} ಕ್ಕಿಂತ ಮೊದಲು ಹಿಂತಿರುಗಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಸರಕುಗಳು ಡೆಲಿವರಿ ಆಗಿವೆ',
          body: '<p>ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಒಂದು ಭಾಗ ಡೆಲಿವರಿ ಆಗಿದೆ. ಹಾನಿ ಅಥವಾ ಕೊರತೆಯನ್ನು {{datetime claimBy}} ಕ್ಕಿಂತ ಮೊದಲು ವರದಿ ಮಾಡಿ, ಅಥವಾ ಸರಕುಗಳನ್ನು {{datetime returnBy}} ಕ್ಕಿಂತ ಮೊದಲು ಹಿಂತಿರುಗಿಸಿ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.order_cancelled': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपके ऑर्डर का एक हिस्सा रद्द कर दिया गया है। इसके लिए आपने जो भुगतान किया, वह आपके भुगतान के तरीके में वापस जाएगा।',
        },
        email: {
          subject: '{{brand.name}}: आपके ऑर्डर का एक हिस्सा रद्द हो गया',
          body: '<p>आपके ऑर्डर का एक हिस्सा रद्द कर दिया गया है। इसके लिए आपने जो भुगतान किया, वह आपके भुगतान के तरीके में वापस जाएगा।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಒಂದು ಭಾಗ ರದ್ದಾಗಿದೆ. ಅದಕ್ಕಾಗಿ ನೀವು ಪಾವತಿಸಿದ ಹಣ ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಒಂದು ಭಾಗ ರದ್ದಾಗಿದೆ',
          body: '<p>ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಒಂದು ಭಾಗ ರದ್ದಾಗಿದೆ. ಅದಕ್ಕಾಗಿ ನೀವು ಪಾವತಿಸಿದ ಹಣ ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತದೆ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.order_cancelled_seller': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपका बेचा हुआ एक ऑर्डर रद्द कर दिया गया है। इसे न भेजें; अगर इसका पिकअप बुक था, तो वह भी रद्द हो गया है।',
        },
        email: {
          subject: '{{brand.name}}: एक ऑर्डर रद्द हो गया',
          body: '<p>आपका बेचा हुआ एक ऑर्डर रद्द कर दिया गया है। इसे न भेजें; अगर इसका पिकअप बुक था, तो वह भी रद्द हो गया है।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನೀವು ಮಾರಾಟ ಮಾಡಿದ ಆರ್ಡರ್ ಒಂದು ರದ್ದಾಗಿದೆ. ಅದನ್ನು ಕಳುಹಿಸಬೇಡಿ; ಅದರ ಪಿಕಪ್ ಬುಕ್ ಆಗಿದ್ದರೆ, ಅದೂ ರದ್ದಾಗಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಒಂದು ಆರ್ಡರ್ ರದ್ದಾಗಿದೆ',
          body: '<p>ನೀವು ಮಾರಾಟ ಮಾಡಿದ ಆರ್ಡರ್ ಒಂದು ರದ್ದಾಗಿದೆ. ಅದನ್ನು ಕಳುಹಿಸಬೇಡಿ; ಅದರ ಪಿಕಪ್ ಬುಕ್ ಆಗಿದ್ದರೆ, ಅದೂ ರದ್ದಾಗಿದೆ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.refund_started': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{money amount}} आपके भुगतान के तरीके में वापस भेजे जा रहे हैं। {{date expectedBy}} तक इसकी उम्मीद करें।',
        },
        email: {
          subject: '{{brand.name}}: आपका रिफ़ंड आ रहा है',
          body: '<p>{{money amount}} आपके भुगतान के तरीके में वापस भेजे जा रहे हैं। {{date expectedBy}} तक इसकी उम्मीद करें।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{money amount}} ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತಿದೆ. {{date expectedBy}} ರೊಳಗೆ ಅದನ್ನು ನಿರೀಕ್ಷಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಮರುಪಾವತಿ ಬರುತ್ತಿದೆ',
          body: '<p>{{money amount}} ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತಿದೆ. {{date expectedBy}} ರೊಳಗೆ ಅದನ್ನು ನಿರೀಕ್ಷಿಸಿ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.sample_refund_started': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपने वह प्रोडक्ट ऑर्डर किया जिसका सैंपल लिया था, इसलिए {{money amount}} आपके भुगतान के तरीके में वापस भेजे जा रहे हैं। {{date expectedBy}} तक इसकी उम्मीद करें।',
        },
        email: {
          subject: '{{brand.name}}: आपकी सैंपल फ़ीस वापस आ रही है',
          body: '<p>आपने वह प्रोडक्ट ऑर्डर किया जिसका सैंपल लिया था, इसलिए {{money amount}} आपके भुगतान के तरीके में वापस भेजे जा रहे हैं। {{date expectedBy}} तक इसकी उम्मीद करें।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನೀವು ಸ್ಯಾಂಪಲ್ ಪಡೆದ ಉತ್ಪನ್ನವನ್ನು ಆರ್ಡರ್ ಮಾಡಿದ್ದೀರಿ, ಆದ್ದರಿಂದ {{money amount}} ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತಿದೆ. {{date expectedBy}} ರೊಳಗೆ ಅದನ್ನು ನಿರೀಕ್ಷಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಸ್ಯಾಂಪಲ್ ಶುಲ್ಕ ಹಿಂತಿರುಗುತ್ತಿದೆ',
          body: '<p>ನೀವು ಸ್ಯಾಂಪಲ್ ಪಡೆದ ಉತ್ಪನ್ನವನ್ನು ಆರ್ಡರ್ ಮಾಡಿದ್ದೀರಿ, ಆದ್ದರಿಂದ {{money amount}} ನಿಮ್ಮ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತಿದೆ. {{date expectedBy}} ರೊಳಗೆ ಅದನ್ನು ನಿರೀಕ್ಷಿಸಿ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.ready_for_pickup': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपके ऑर्डर का एक हिस्सा विक्रेता की दुकान पर लेने के लिए तैयार है। काउंटर पर विक्रेता को यह कोड दें: {{code}}। इसे किसी और के साथ साझा न करें।',
        },
        email: {
          subject: '{{brand.name}}: आपका ऑर्डर लेने के लिए तैयार है',
          body: '<p>आपके ऑर्डर का एक हिस्सा विक्रेता की दुकान पर लेने के लिए तैयार है। काउंटर पर विक्रेता को यह कोड दें: {{code}}। इसे किसी और के साथ साझा न करें।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಒಂದು ಭಾಗ ಮಾರಾಟಗಾರರ ಅಂಗಡಿಯಲ್ಲಿ ಪಡೆಯಲು ಸಿದ್ಧವಾಗಿದೆ. ಕೌಂಟರ್‌ನಲ್ಲಿ ಮಾರಾಟಗಾರರಿಗೆ ಈ ಕೋಡ್ ನೀಡಿ: {{code}}. ಇದನ್ನು ಬೇರೆ ಯಾರೊಂದಿಗೂ ಹಂಚಿಕೊಳ್ಳಬೇಡಿ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಆರ್ಡರ್ ಪಡೆಯಲು ಸಿದ್ಧವಾಗಿದೆ',
          body: '<p>ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಒಂದು ಭಾಗ ಮಾರಾಟಗಾರರ ಅಂಗಡಿಯಲ್ಲಿ ಪಡೆಯಲು ಸಿದ್ಧವಾಗಿದೆ. ಕೌಂಟರ್‌ನಲ್ಲಿ ಮಾರಾಟಗಾರರಿಗೆ ಈ ಕೋಡ್ ನೀಡಿ: {{code}}. ಇದನ್ನು ಬೇರೆ ಯಾರೊಂದಿಗೂ ಹಂಚಿಕೊಳ್ಳಬೇಡಿ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.reorder_due': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपका तय रीऑर्डर देय है। आज की कीमतों पर यह {{money amount}} का है। इसे जाँचें और अपनी कार्ट में डालें: जब तक आप भुगतान नहीं करते, कुछ भी नहीं खरीदा जाता।',
        },
        email: {
          subject: '{{brand.name}}: आपका तय रीऑर्डर देय है',
          body: '<p>आपका तय रीऑर्डर देय है। आज की कीमतों पर यह {{money amount}} का है। इसे जाँचें और अपनी कार्ट में डालें: जब तक आप भुगतान नहीं करते, कुछ भी नहीं खरीदा जाता।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ನಿಗದಿತ ಮರು-ಆರ್ಡರ್ ಬಾಕಿ ಇದೆ. ಇಂದಿನ ಬೆಲೆಗಳಲ್ಲಿ ಅದು {{money amount}} ಆಗುತ್ತದೆ. ಅದನ್ನು ಪರಿಶೀಲಿಸಿ ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ ಸೇರಿಸಿ: ನೀವು ಪಾವತಿಸುವವರೆಗೆ ಏನನ್ನೂ ಖರೀದಿಸಲಾಗುವುದಿಲ್ಲ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ನಿಗದಿತ ಮರು-ಆರ್ಡರ್ ಬಾಕಿ ಇದೆ',
          body: '<p>ನಿಮ್ಮ ನಿಗದಿತ ಮರು-ಆರ್ಡರ್ ಬಾಕಿ ಇದೆ. ಇಂದಿನ ಬೆಲೆಗಳಲ್ಲಿ ಅದು {{money amount}} ಆಗುತ್ತದೆ. ಅದನ್ನು ಪರಿಶೀಲಿಸಿ ನಿಮ್ಮ ಕಾರ್ಟ್‌ಗೆ ಸೇರಿಸಿ: ನೀವು ಪಾವತಿಸುವವರೆಗೆ ಏನನ್ನೂ ಖರೀದಿಸಲಾಗುವುದಿಲ್ಲ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.supplier_credit_due': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{supplier}} की उधारी पर आपके ऑर्डर का {{money amount}} {{date dueOn}} तक चुकाना है। {{supplier}} को सीधे भुगतान करें: {{brand.name}} यह पैसा न लेता है, न उधार देता है।',
        },
        email: {
          subject: '{{brand.name}}: उधार पर आपका ऑर्डर देय होने वाला है',
          body: '<p>{{supplier}} की उधारी पर आपके ऑर्डर का {{money amount}} {{date dueOn}} तक चुकाना है। {{supplier}} को सीधे भुगतान करें: {{brand.name}} यह पैसा न लेता है, न उधार देता है।</p><p><a href="{{link}}">अपनी उधारी देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{supplier}} ಅವರ ಉದ್ರಿಯ ಮೇಲಿನ ನಿಮ್ಮ ಆರ್ಡರ್‌ನ {{money amount}} ಅನ್ನು {{date dueOn}} ರೊಳಗೆ ಪಾವತಿಸಬೇಕು. {{supplier}} ಅವರಿಗೇ ನೇರವಾಗಿ ಪಾವತಿಸಿ: {{brand.name}} ಈ ಹಣವನ್ನು ಸಂಗ್ರಹಿಸುವುದಿಲ್ಲ ಅಥವಾ ಸಾಲ ನೀಡುವುದಿಲ್ಲ.',
        },
        email: {
          subject: '{{brand.name}}: ಉದ್ರಿಯ ಮೇಲಿನ ನಿಮ್ಮ ಆರ್ಡರ್ ಪಾವತಿಗೆ ಬರುತ್ತಿದೆ',
          body: '<p>{{supplier}} ಅವರ ಉದ್ರಿಯ ಮೇಲಿನ ನಿಮ್ಮ ಆರ್ಡರ್‌ನ {{money amount}} ಅನ್ನು {{date dueOn}} ರೊಳಗೆ ಪಾವತಿಸಬೇಕು. {{supplier}} ಅವರಿಗೇ ನೇರವಾಗಿ ಪಾವತಿಸಿ: {{brand.name}} ಈ ಹಣವನ್ನು ಸಂಗ್ರಹಿಸುವುದಿಲ್ಲ ಅಥವಾ ಸಾಲ ನೀಡುವುದಿಲ್ಲ.</p><p><a href="{{link}}">ನಿಮ್ಮ ಉದ್ರಿಯನ್ನು ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.supplier_credit_overdue': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{supplier}} की उधारी पर आपके ऑर्डर का {{money amount}} देय तिथि {{date dueOn}} के बाद भी बकाया है। {{supplier}} को सीधे भुगतान करें: {{brand.name}} यह पैसा न लेता है, न उधार देता है।',
        },
        email: {
          subject: '{{brand.name}}: उधार पर आपके ऑर्डर की देय तिथि निकल चुकी है',
          body: '<p>{{supplier}} की उधारी पर आपके ऑर्डर का {{money amount}} देय तिथि {{date dueOn}} के बाद भी बकाया है। {{supplier}} को सीधे भुगतान करें: {{brand.name}} यह पैसा न लेता है, न उधार देता है।</p><p><a href="{{link}}">अपनी उधारी देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{supplier}} ಅವರ ಉದ್ರಿಯ ಮೇಲಿನ ನಿಮ್ಮ ಆರ್ಡರ್‌ನ {{money amount}} ಪಾವತಿ ದಿನ {{date dueOn}} ಕಳೆದರೂ ಬಾಕಿ ಇದೆ. {{supplier}} ಅವರಿಗೇ ನೇರವಾಗಿ ಪಾವತಿಸಿ: {{brand.name}} ಈ ಹಣವನ್ನು ಸಂಗ್ರಹಿಸುವುದಿಲ್ಲ ಅಥವಾ ಸಾಲ ನೀಡುವುದಿಲ್ಲ.',
        },
        email: {
          subject: '{{brand.name}}: ಉದ್ರಿಯ ಮೇಲಿನ ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಪಾವತಿ ದಿನ ಕಳೆದಿದೆ',
          body: '<p>{{supplier}} ಅವರ ಉದ್ರಿಯ ಮೇಲಿನ ನಿಮ್ಮ ಆರ್ಡರ್‌ನ {{money amount}} ಪಾವತಿ ದಿನ {{date dueOn}} ಕಳೆದರೂ ಬಾಕಿ ಇದೆ. {{supplier}} ಅವರಿಗೇ ನೇರವಾಗಿ ಪಾವತಿಸಿ: {{brand.name}} ಈ ಹಣವನ್ನು ಸಂಗ್ರಹಿಸುವುದಿಲ್ಲ ಅಥವಾ ಸಾಲ ನೀಡುವುದಿಲ್ಲ.</p><p><a href="{{link}}">ನಿಮ್ಮ ಉದ್ರಿಯನ್ನು ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.supplier_credit_msme_due': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{supplier}} एक पंजीकृत MSME है। उसकी उधारी पर आपके ऑर्डर का {{money amount}} {{date dueOn}} तक चुकाना है, जो कानून में दी गई अंतिम तिथि है। बाद में चुकाने पर आपका व्यवसाय इसे आयकर में खर्च के रूप में उसी वर्ष दिखा पाएगा जिसमें भुगतान हो, और आपूर्तिकर्ता ब्याज ले सकता है। {{supplier}} को सीधे भुगतान करें: {{brand.name}} यह पैसा न लेता है, न उधार देता है।',
        },
        email: {
          subject: '{{brand.name}}: अपने MSME आपूर्तिकर्ता को समय पर भुगतान करें',
          body: '<p>{{supplier}} एक पंजीकृत MSME है। उसकी उधारी पर आपके ऑर्डर का {{money amount}} {{date dueOn}} तक चुकाना है, जो कानून में दी गई अंतिम तिथि है। बाद में चुकाने पर आपका व्यवसाय इसे आयकर में खर्च के रूप में उसी वर्ष दिखा पाएगा जिसमें भुगतान हो, और आपूर्तिकर्ता ब्याज ले सकता है। {{supplier}} को सीधे भुगतान करें: {{brand.name}} यह पैसा न लेता है, न उधार देता है।</p><p><a href="{{link}}">अपने MSME बकाया देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{supplier}} ನೋಂದಾಯಿತ MSME ಆಗಿದೆ. ಅವರ ಉದ್ರಿಯ ಮೇಲಿನ ನಿಮ್ಮ ಆರ್ಡರ್‌ನ {{money amount}} ಅನ್ನು ಕಾನೂನು ಅನುಮತಿಸುವ ದಿನವಾದ {{date dueOn}} ರೊಳಗೆ ಪಾವತಿಸಬೇಕು. ತಡವಾಗಿ ಪಾವತಿಸಿದರೆ, ಪಾವತಿಸಿದ ವರ್ಷದಲ್ಲಿ ಮಾತ್ರ ನಿಮ್ಮ ವ್ಯವಹಾರ ಇದನ್ನು ಆದಾಯ ತೆರಿಗೆಯಲ್ಲಿ ವೆಚ್ಚವಾಗಿ ತೋರಿಸಬಹುದು, ಮತ್ತು ಪೂರೈಕೆದಾರರು ಬಡ್ಡಿ ವಿಧಿಸಬಹುದು. {{supplier}} ಅವರಿಗೇ ನೇರವಾಗಿ ಪಾವತಿಸಿ: {{brand.name}} ಈ ಹಣವನ್ನು ಸಂಗ್ರಹಿಸುವುದಿಲ್ಲ ಅಥವಾ ಸಾಲ ನೀಡುವುದಿಲ್ಲ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ MSME ಪೂರೈಕೆದಾರರಿಗೆ ಸಮಯಕ್ಕೆ ಪಾವತಿಸಿ',
          body: '<p>{{supplier}} ನೋಂದಾಯಿತ MSME ಆಗಿದೆ. ಅವರ ಉದ್ರಿಯ ಮೇಲಿನ ನಿಮ್ಮ ಆರ್ಡರ್‌ನ {{money amount}} ಅನ್ನು ಕಾನೂನು ಅನುಮತಿಸುವ ದಿನವಾದ {{date dueOn}} ರೊಳಗೆ ಪಾವತಿಸಬೇಕು. ತಡವಾಗಿ ಪಾವತಿಸಿದರೆ, ಪಾವತಿಸಿದ ವರ್ಷದಲ್ಲಿ ಮಾತ್ರ ನಿಮ್ಮ ವ್ಯವಹಾರ ಇದನ್ನು ಆದಾಯ ತೆರಿಗೆಯಲ್ಲಿ ವೆಚ್ಚವಾಗಿ ತೋರಿಸಬಹುದು, ಮತ್ತು ಪೂರೈಕೆದಾರರು ಬಡ್ಡಿ ವಿಧಿಸಬಹುದು. {{supplier}} ಅವರಿಗೇ ನೇರವಾಗಿ ಪಾವತಿಸಿ: {{brand.name}} ಈ ಹಣವನ್ನು ಸಂಗ್ರಹಿಸುವುದಿಲ್ಲ ಅಥವಾ ಸಾಲ ನೀಡುವುದಿಲ್ಲ.</p><p><a href="{{link}}">ನಿಮ್ಮ MSME ಬಾಕಿಗಳನ್ನು ನೋಡಿ</a></p>',
        },
      },
    },
  },
  'marketplace.supplier_credit_msme_overdue': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{supplier}} एक पंजीकृत MSME है। उसकी उधारी पर आपके ऑर्डर का {{money amount}} देय तिथि {{date dueOn}} के बाद भी बकाया है। वित्त वर्ष के अंत तक न चुकाने पर आपका व्यवसाय इसे उस वर्ष के आयकर में खर्च नहीं दिखा पाएगा, केवल भुगतान वाले वर्ष में; आपूर्तिकर्ता ब्याज भी ले सकता है। {{supplier}} को सीधे भुगतान करें: {{brand.name}} यह पैसा न लेता है, न उधार देता है।',
        },
        email: {
          subject: '{{brand.name}}: आपके MSME आपूर्तिकर्ता की देय तिथि निकल चुकी है',
          body: '<p>{{supplier}} एक पंजीकृत MSME है। उसकी उधारी पर आपके ऑर्डर का {{money amount}} देय तिथि {{date dueOn}} के बाद भी बकाया है। वित्त वर्ष के अंत तक न चुकाने पर आपका व्यवसाय इसे उस वर्ष के आयकर में खर्च नहीं दिखा पाएगा, केवल भुगतान वाले वर्ष में; आपूर्तिकर्ता ब्याज भी ले सकता है। {{supplier}} को सीधे भुगतान करें: {{brand.name}} यह पैसा न लेता है, न उधार देता है।</p><p><a href="{{link}}">अपने MSME बकाया देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{supplier}} ನೋಂದಾಯಿತ MSME ಆಗಿದೆ. ಅವರ ಉದ್ರಿಯ ಮೇಲಿನ ನಿಮ್ಮ ಆರ್ಡರ್‌ನ {{money amount}} ಪಾವತಿ ದಿನ {{date dueOn}} ಕಳೆದರೂ ಬಾಕಿ ಇದೆ. ಹಣಕಾಸು ವರ್ಷ ಮುಗಿಯುವಾಗಲೂ ಬಾಕಿ ಇದ್ದರೆ, ನಿಮ್ಮ ವ್ಯವಹಾರ ಇದನ್ನು ಆ ವರ್ಷದ ಆದಾಯ ತೆರಿಗೆಯಲ್ಲಿ ವೆಚ್ಚವಾಗಿ ತೋರಿಸಲಾಗದು, ಪಾವತಿಸಿದ ವರ್ಷದಲ್ಲಿ ಮಾತ್ರ; ಪೂರೈಕೆದಾರರು ಬಡ್ಡಿಯನ್ನೂ ವಿಧಿಸಬಹುದು. {{supplier}} ಅವರಿಗೇ ನೇರವಾಗಿ ಪಾವತಿಸಿ: {{brand.name}} ಈ ಹಣವನ್ನು ಸಂಗ್ರಹಿಸುವುದಿಲ್ಲ ಅಥವಾ ಸಾಲ ನೀಡುವುದಿಲ್ಲ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ MSME ಪೂರೈಕೆದಾರರ ಪಾವತಿ ದಿನ ಕಳೆದಿದೆ',
          body: '<p>{{supplier}} ನೋಂದಾಯಿತ MSME ಆಗಿದೆ. ಅವರ ಉದ್ರಿಯ ಮೇಲಿನ ನಿಮ್ಮ ಆರ್ಡರ್‌ನ {{money amount}} ಪಾವತಿ ದಿನ {{date dueOn}} ಕಳೆದರೂ ಬಾಕಿ ಇದೆ. ಹಣಕಾಸು ವರ್ಷ ಮುಗಿಯುವಾಗಲೂ ಬಾಕಿ ಇದ್ದರೆ, ನಿಮ್ಮ ವ್ಯವಹಾರ ಇದನ್ನು ಆ ವರ್ಷದ ಆದಾಯ ತೆರಿಗೆಯಲ್ಲಿ ವೆಚ್ಚವಾಗಿ ತೋರಿಸಲಾಗದು, ಪಾವತಿಸಿದ ವರ್ಷದಲ್ಲಿ ಮಾತ್ರ; ಪೂರೈಕೆದಾರರು ಬಡ್ಡಿಯನ್ನೂ ವಿಧಿಸಬಹುದು. {{supplier}} ಅವರಿಗೇ ನೇರವಾಗಿ ಪಾವತಿಸಿ: {{brand.name}} ಈ ಹಣವನ್ನು ಸಂಗ್ರಹಿಸುವುದಿಲ್ಲ ಅಥವಾ ಸಾಲ ನೀಡುವುದಿಲ್ಲ.</p><p><a href="{{link}}">ನಿಮ್ಮ MSME ಬಾಕಿಗಳನ್ನು ನೋಡಿ</a></p>',
        },
      },
    },
  },
  'marketplace.boq_schedule_alert': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपके व्यवसाय की BOQ की पंक्तियों का ऑर्डर देना है: {{overdue}} की ऑर्डर-तिथि निकल चुकी है, {{atRisk}} का ऑर्डर कुछ दिनों में देना है और {{leadTimeUnknown}} का लीड टाइम पता नहीं है। इन्हें समय पर ऑर्डर करें, या इनकी ज़रूरत की तारीख़ बदलें।',
        },
        email: {
          subject: '{{brand.name}}: ऑर्डर करने के लिए BOQ की पंक्तियाँ',
          body: '<p>आपके व्यवसाय की BOQ की पंक्तियों का ऑर्डर देना है: {{overdue}} की ऑर्डर-तिथि निकल चुकी है, {{atRisk}} का ऑर्डर कुछ दिनों में देना है और {{leadTimeUnknown}} का लीड टाइम पता नहीं है। इन्हें समय पर ऑर्डर करें, या इनकी ज़रूरत की तारीख़ बदलें।</p><p><a href="{{link}}">शेड्यूल देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ವ್ಯವಹಾರದ BOQ ಸಾಲುಗಳನ್ನು ಆರ್ಡರ್ ಮಾಡಬೇಕಿದೆ: {{overdue}} ಸಾಲುಗಳ ಆರ್ಡರ್ ದಿನಾಂಕ ಕಳೆದಿದೆ, {{atRisk}} ಸಾಲುಗಳನ್ನು ಕೆಲವೇ ದಿನಗಳಲ್ಲಿ ಆರ್ಡರ್ ಮಾಡಬೇಕು ಮತ್ತು {{leadTimeUnknown}} ಸಾಲುಗಳ ಲೀಡ್ ಟೈಮ್ ತಿಳಿದಿಲ್ಲ. ಅವುಗಳನ್ನು ಸಮಯಕ್ಕೆ ಆರ್ಡರ್ ಮಾಡಿ, ಅಥವಾ ಅವುಗಳ ಅಗತ್ಯ ದಿನಾಂಕವನ್ನು ಬದಲಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಆರ್ಡರ್ ಮಾಡಬೇಕಾದ BOQ ಸಾಲುಗಳು',
          body: '<p>ನಿಮ್ಮ ವ್ಯವಹಾರದ BOQ ಸಾಲುಗಳನ್ನು ಆರ್ಡರ್ ಮಾಡಬೇಕಿದೆ: {{overdue}} ಸಾಲುಗಳ ಆರ್ಡರ್ ದಿನಾಂಕ ಕಳೆದಿದೆ, {{atRisk}} ಸಾಲುಗಳನ್ನು ಕೆಲವೇ ದಿನಗಳಲ್ಲಿ ಆರ್ಡರ್ ಮಾಡಬೇಕು ಮತ್ತು {{leadTimeUnknown}} ಸಾಲುಗಳ ಲೀಡ್ ಟೈಮ್ ತಿಳಿದಿಲ್ಲ. ಅವುಗಳನ್ನು ಸಮಯಕ್ಕೆ ಆರ್ಡರ್ ಮಾಡಿ, ಅಥವಾ ಅವುಗಳ ಅಗತ್ಯ ದಿನಾಂಕವನ್ನು ಬದಲಿಸಿ.</p><p><a href="{{link}}">ವೇಳಾಪಟ್ಟಿ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'commerce.gstr2b_at_risk': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{period}} के लिए आपकी बही में {{count}} ख़रीद बिल या नोट आपके आयात किए GSTR-2B में नहीं हैं, इसलिए उनका इनपुट टैक्स क्रेडिट जोखिम में है। उन आपूर्तिकर्ताओं से इन्हें दर्ज करने को कहें।',
        },
        email: {
          subject: '{{brand.name}}: GSTR-2B में नहीं मिले बिल',
          body: '<p>{{period}} के लिए आपकी बही में {{count}} ख़रीद बिल या नोट आपके आयात किए GSTR-2B में नहीं हैं, इसलिए उनका इनपुट टैक्स क्रेडिट जोखिम में है। उन आपूर्तिकर्ताओं से इन्हें दर्ज करने को कहें।</p><p><a href="{{link}}">मिलान खोलें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{period}} ಅವಧಿಗೆ ನಿಮ್ಮ ಪುಸ್ತಕಗಳಲ್ಲಿರುವ {{count}} ಖರೀದಿ ಬಿಲ್‌ಗಳು ಅಥವಾ ನೋಟ್‌ಗಳು ನೀವು ಆಮದು ಮಾಡಿದ GSTR-2B ಯಲ್ಲಿ ಇಲ್ಲ, ಆದ್ದರಿಂದ ಅವುಗಳ ಇನ್‌ಪುಟ್ ಟ್ಯಾಕ್ಸ್ ಕ್ರೆಡಿಟ್ ಅಪಾಯದಲ್ಲಿದೆ. ಆ ಪೂರೈಕೆದಾರರಿಗೆ ಅವುಗಳನ್ನು ದಾಖಲಿಸಲು ಕೇಳಿ.',
        },
        email: {
          subject: '{{brand.name}}: GSTR-2B ಯಲ್ಲಿ ಇಲ್ಲದ ಬಿಲ್‌ಗಳು',
          body: '<p>{{period}} ಅವಧಿಗೆ ನಿಮ್ಮ ಪುಸ್ತಕಗಳಲ್ಲಿರುವ {{count}} ಖರೀದಿ ಬಿಲ್‌ಗಳು ಅಥವಾ ನೋಟ್‌ಗಳು ನೀವು ಆಮದು ಮಾಡಿದ GSTR-2B ಯಲ್ಲಿ ಇಲ್ಲ, ಆದ್ದರಿಂದ ಅವುಗಳ ಇನ್‌ಪುಟ್ ಟ್ಯಾಕ್ಸ್ ಕ್ರೆಡಿಟ್ ಅಪಾಯದಲ್ಲಿದೆ. ಆ ಪೂರೈಕೆದಾರರಿಗೆ ಅವುಗಳನ್ನು ದಾಖಲಿಸಲು ಕೇಳಿ.</p><p><a href="{{link}}">ಹೊಂದಾಣಿಕೆ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.order_delayed': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'विक्रेता ने हमें बताया है कि आपके ऑर्डर का एक हिस्सा तय तारीख़ के बाद पहुँचेगा। अब यह {{date expectedDate}} तक पहुँचने की उम्मीद है। हमारी टीम इस पर नज़र रख रही है; आपको कुछ करने की ज़रूरत नहीं है।',
        },
        email: {
          subject: '{{brand.name}}: आपकी डिलीवरी में देरी है',
          body: '<p>विक्रेता ने हमें बताया है कि आपके ऑर्डर का एक हिस्सा तय तारीख़ के बाद पहुँचेगा। अब यह {{date expectedDate}} तक पहुँचने की उम्मीद है। हमारी टीम इस पर नज़र रख रही है; आपको कुछ करने की ज़रूरत नहीं है।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಒಂದು ಭಾಗ ಭರವಸೆ ನೀಡಿದ ದಿನಾಂಕಕ್ಕಿಂತ ತಡವಾಗಿ ತಲುಪಲಿದೆ ಎಂದು ಮಾರಾಟಗಾರರು ನಮಗೆ ತಿಳಿಸಿದ್ದಾರೆ. ಈಗ ಅದು {{date expectedDate}} ರೊಳಗೆ ತಲುಪುವ ನಿರೀಕ್ಷೆಯಿದೆ. ನಮ್ಮ ತಂಡ ಇದನ್ನು ಗಮನಿಸುತ್ತಿದೆ; ನೀವು ಏನೂ ಮಾಡಬೇಕಿಲ್ಲ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಡೆಲಿವರಿ ತಡವಾಗಿದೆ',
          body: '<p>ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಒಂದು ಭಾಗ ಭರವಸೆ ನೀಡಿದ ದಿನಾಂಕಕ್ಕಿಂತ ತಡವಾಗಿ ತಲುಪಲಿದೆ ಎಂದು ಮಾರಾಟಗಾರರು ನಮಗೆ ತಿಳಿಸಿದ್ದಾರೆ. ಈಗ ಅದು {{date expectedDate}} ರೊಳಗೆ ತಲುಪುವ ನಿರೀಕ್ಷೆಯಿದೆ. ನಮ್ಮ ತಂಡ ಇದನ್ನು ಗಮನಿಸುತ್ತಿದೆ; ನೀವು ಏನೂ ಮಾಡಬೇಕಿಲ್ಲ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.delivery_attempt_failed': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपके ऑर्डर के एक हिस्से की डिलीवरी की कोशिश की गई, पर वह पूरी नहीं हो सकी। हमारी टीम इसे दोबारा तय करने के लिए आपसे संपर्क करेगी; कृपया सामान लेने के लिए साइट पर किसी को रखें।',
        },
        email: {
          subject: '{{brand.name}}: एक डिलीवरी पूरी नहीं हो सकी',
          body: '<p>आपके ऑर्डर के एक हिस्से की डिलीवरी की कोशिश की गई, पर वह पूरी नहीं हो सकी। हमारी टीम इसे दोबारा तय करने के लिए आपसे संपर्क करेगी; कृपया सामान लेने के लिए साइट पर किसी को रखें।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಒಂದು ಭಾಗದ ಡೆಲಿವರಿಗೆ ಪ್ರಯತ್ನಿಸಲಾಯಿತು, ಆದರೆ ಅದು ಪೂರ್ಣಗೊಳ್ಳಲಿಲ್ಲ. ಅದನ್ನು ಮತ್ತೆ ವ್ಯವಸ್ಥೆ ಮಾಡಲು ನಮ್ಮ ತಂಡ ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸುತ್ತದೆ; ಸರಕು ಸ್ವೀಕರಿಸಲು ದಯವಿಟ್ಟು ಸೈಟ್‌ನಲ್ಲಿ ಯಾರಾದರೂ ಇರುವಂತೆ ನೋಡಿಕೊಳ್ಳಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಒಂದು ಡೆಲಿವರಿ ಪೂರ್ಣಗೊಳ್ಳಲಿಲ್ಲ',
          body: '<p>ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಒಂದು ಭಾಗದ ಡೆಲಿವರಿಗೆ ಪ್ರಯತ್ನಿಸಲಾಯಿತು, ಆದರೆ ಅದು ಪೂರ್ಣಗೊಳ್ಳಲಿಲ್ಲ. ಅದನ್ನು ಮತ್ತೆ ವ್ಯವಸ್ಥೆ ಮಾಡಲು ನಮ್ಮ ತಂಡ ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸುತ್ತದೆ; ಸರಕು ಸ್ವೀಕರಿಸಲು ದಯವಿಟ್ಟು ಸೈಟ್‌ನಲ್ಲಿ ಯಾರಾದರೂ ಇರುವಂತೆ ನೋಡಿಕೊಳ್ಳಿ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.order_extra_proposed': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'विक्रेता ने आपके ऑर्डर के एक हिस्से पर GST से पहले {{money amount}} का अतिरिक्त शुल्क माँगा है। जब तक आप इसे मंज़ूर नहीं करते, कुछ भी देय नहीं है। इसे मंज़ूर या नामंज़ूर करने के लिए ऑर्डर खोलें।',
        },
        email: {
          subject: '{{brand.name}}: विक्रेता ने अतिरिक्त शुल्क माँगा है',
          body: '<p>विक्रेता ने आपके ऑर्डर के एक हिस्से पर GST से पहले {{money amount}} का अतिरिक्त शुल्क माँगा है। जब तक आप इसे मंज़ूर नहीं करते, कुछ भी देय नहीं है। इसे मंज़ूर या नामंज़ूर करने के लिए ऑर्डर खोलें।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಒಂದು ಭಾಗಕ್ಕೆ ಮಾರಾಟಗಾರರು GST ಗೆ ಮೊದಲು {{money amount}} ಹೆಚ್ಚುವರಿ ಶುಲ್ಕ ಕೇಳಿದ್ದಾರೆ. ನೀವು ಒಪ್ಪುವವರೆಗೆ ಏನೂ ಬಾಕಿಯಿಲ್ಲ. ಅದನ್ನು ಒಪ್ಪಲು ಅಥವಾ ನಿರಾಕರಿಸಲು ಆರ್ಡರ್ ತೆರೆಯಿರಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಮಾರಾಟಗಾರರು ಹೆಚ್ಚುವರಿ ಶುಲ್ಕ ಕೇಳಿದ್ದಾರೆ',
          body: '<p>ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಒಂದು ಭಾಗಕ್ಕೆ ಮಾರಾಟಗಾರರು GST ಗೆ ಮೊದಲು {{money amount}} ಹೆಚ್ಚುವರಿ ಶುಲ್ಕ ಕೇಳಿದ್ದಾರೆ. ನೀವು ಒಪ್ಪುವವರೆಗೆ ಏನೂ ಬಾಕಿಯಿಲ್ಲ. ಅದನ್ನು ಒಪ್ಪಲು ಅಥವಾ ನಿರಾಕರಿಸಲು ಆರ್ಡರ್ ತೆರೆಯಿರಿ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.return_requested': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'एक ग्राहक किसी ऑर्डर का सामान लौटा रहा है। आप तक पहुँचने पर इसे जाँचें; तभी ग्राहक को रिफ़ंड या बदले में दूसरा सामान भेजा जाएगा।',
        },
        email: {
          subject: '{{brand.name}}: सामान वापस आ रहा है',
          body: '<p>एक ग्राहक किसी ऑर्डर का सामान लौटा रहा है। आप तक पहुँचने पर इसे जाँचें; तभी ग्राहक को रिफ़ंड या बदले में दूसरा सामान भेजा जाएगा।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಗ್ರಾಹಕರೊಬ್ಬರು ಆರ್ಡರ್ ಒಂದರ ಸರಕುಗಳನ್ನು ಹಿಂತಿರುಗಿಸುತ್ತಿದ್ದಾರೆ. ಅವು ನಿಮಗೆ ತಲುಪಿದಾಗ ಪರಿಶೀಲಿಸಿ; ಆಗ ಗ್ರಾಹಕರಿಗೆ ಮರುಪಾವತಿ ಅಥವಾ ಬದಲಿ ಸರಕು ಕಳುಹಿಸಲಾಗುತ್ತದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಸರಕುಗಳು ಹಿಂತಿರುಗುತ್ತಿವೆ',
          body: '<p>ಗ್ರಾಹಕರೊಬ್ಬರು ಆರ್ಡರ್ ಒಂದರ ಸರಕುಗಳನ್ನು ಹಿಂತಿರುಗಿಸುತ್ತಿದ್ದಾರೆ. ಅವು ನಿಮಗೆ ತಲುಪಿದಾಗ ಪರಿಶೀಲಿಸಿ; ಆಗ ಗ್ರಾಹಕರಿಗೆ ಮರುಪಾವತಿ ಅಥವಾ ಬದಲಿ ಸರಕು ಕಳುಹಿಸಲಾಗುತ್ತದೆ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.claim_raised': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ग्राहक ने एक डिलीवरी में नुकसान या कमी की सूचना दी है। हमारे फ़ैसले तक आपका भुगतान रुका रहेगा।',
        },
        email: {
          subject: '{{brand.name}}: आपकी डिलीवरी पर एक क्लेम',
          body: '<p>ग्राहक ने एक डिलीवरी में नुकसान या कमी की सूचना दी है। हमारे फ़ैसले तक आपका भुगतान रुका रहेगा।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಗ್ರಾಹಕರು ಒಂದು ಡೆಲಿವರಿಯಲ್ಲಿ ಹಾನಿ ಅಥವಾ ಕೊರತೆಯನ್ನು ವರದಿ ಮಾಡಿದ್ದಾರೆ. ನಾವು ತೀರ್ಮಾನಿಸುವವರೆಗೆ ನಿಮ್ಮ ಪಾವತಿ ತಡೆಹಿಡಿಯಲ್ಪಡುತ್ತದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಡೆಲಿವರಿಯ ಮೇಲೆ ಒಂದು ಕ್ಲೈಮ್',
          body: '<p>ಗ್ರಾಹಕರು ಒಂದು ಡೆಲಿವರಿಯಲ್ಲಿ ಹಾನಿ ಅಥವಾ ಕೊರತೆಯನ್ನು ವರದಿ ಮಾಡಿದ್ದಾರೆ. ನಾವು ತೀರ್ಮಾನಿಸುವವರೆಗೆ ನಿಮ್ಮ ಪಾವತಿ ತಡೆಹಿಡಿಯಲ್ಪಡುತ್ತದೆ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.claim_resolved': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'एक ऑर्डर पर क्लेम का फ़ैसला हो गया है। नतीजा देखने के लिए ऑर्डर खोलें।',
        },
        email: {
          subject: '{{brand.name}}: क्लेम पर फ़ैसला हो गया',
          body: '<p>एक ऑर्डर पर क्लेम का फ़ैसला हो गया है। नतीजा देखने के लिए ऑर्डर खोलें।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಆರ್ಡರ್ ಒಂದರ ಮೇಲಿನ ಕ್ಲೈಮ್ ಬಗ್ಗೆ ತೀರ್ಮಾನವಾಗಿದೆ. ಫಲಿತಾಂಶ ನೋಡಲು ಆರ್ಡರ್ ತೆರೆಯಿರಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಕ್ಲೈಮ್ ಬಗ್ಗೆ ತೀರ್ಮಾನವಾಗಿದೆ',
          body: '<p>ಆರ್ಡರ್ ಒಂದರ ಮೇಲಿನ ಕ್ಲೈಮ್ ಬಗ್ಗೆ ತೀರ್ಮಾನವಾಗಿದೆ. ಫಲಿತಾಂಶ ನೋಡಲು ಆರ್ಡರ್ ತೆರೆಯಿರಿ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'marketplace.order_released': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'रिटर्न अवधि के बाद आपके डिलीवर हुए ऑर्डर का भुगतान आपको जारी कर दिया गया है।',
        },
        email: {
          subject: '{{brand.name}}: आपके ऑर्डर का भुगतान जारी हो गया',
          body: '<p>रिटर्न अवधि के बाद आपके डिलीवर हुए ऑर्डर का भुगतान आपको जारी कर दिया गया है।</p><p><a href="{{link}}">ऑर्डर देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ರಿಟರ್ನ್ ಅವಧಿಯ ನಂತರ ನಿಮ್ಮ ಡೆಲಿವರಿಯಾದ ಆರ್ಡರ್‌ನ ಪಾವತಿಯನ್ನು ನಿಮಗೆ ಬಿಡುಗಡೆ ಮಾಡಲಾಗಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಆರ್ಡರ್‌ನ ಪಾವತಿ ಬಿಡುಗಡೆಯಾಗಿದೆ',
          body: '<p>ರಿಟರ್ನ್ ಅವಧಿಯ ನಂತರ ನಿಮ್ಮ ಡೆಲಿವರಿಯಾದ ಆರ್ಡರ್‌ನ ಪಾವತಿಯನ್ನು ನಿಮಗೆ ಬಿಡುಗಡೆ ಮಾಡಲಾಗಿದೆ.</p><p><a href="{{link}}">ಆರ್ಡರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },

  // A seller's offer at or below its low-stock level (offers.md §5).
  'commerce.offer_low_stock': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपका एक ऑफ़र आपके तय किए गए कम-स्टॉक स्तर पर या उससे नीचे है। इसे फिर से स्टॉक करें, या इसका स्टॉक अपडेट करें, ताकि ग्राहक इसे खरीदते रहें।',
        },
        email: {
          subject: '{{brand.name}}: स्टॉक कम हो रहा है',
          body: '<p>आपका एक ऑफ़र आपके तय किए गए कम-स्टॉक स्तर पर या उससे नीचे है। इसे फिर से स्टॉक करें, या इसका स्टॉक अपडेट करें, ताकि ग्राहक इसे खरीदते रहें।</p><p><a href="{{link}}">ऑफ़र देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಆಫರ್‌ಗಳಲ್ಲಿ ಒಂದು ನೀವು ನಿಗದಿಪಡಿಸಿದ ಕಡಿಮೆ-ಸ್ಟಾಕ್ ಮಟ್ಟದಲ್ಲಿ ಅಥವಾ ಅದಕ್ಕಿಂತ ಕೆಳಗಿದೆ. ಖರೀದಿದಾರರು ಅದನ್ನು ಖರೀದಿಸುತ್ತಲೇ ಇರಲು, ಅದನ್ನು ಮರುಸ್ಟಾಕ್ ಮಾಡಿ ಅಥವಾ ಅದರ ಸ್ಟಾಕ್ ಅಪ್‌ಡೇಟ್ ಮಾಡಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಸ್ಟಾಕ್ ಕಡಿಮೆಯಾಗುತ್ತಿದೆ',
          body: '<p>ನಿಮ್ಮ ಆಫರ್‌ಗಳಲ್ಲಿ ಒಂದು ನೀವು ನಿಗದಿಪಡಿಸಿದ ಕಡಿಮೆ-ಸ್ಟಾಕ್ ಮಟ್ಟದಲ್ಲಿ ಅಥವಾ ಅದಕ್ಕಿಂತ ಕೆಳಗಿದೆ. ಖರೀದಿದಾರರು ಅದನ್ನು ಖರೀದಿಸುತ್ತಲೇ ಇರಲು, ಅದನ್ನು ಮರುಸ್ಟಾಕ್ ಮಾಡಿ ಅಥವಾ ಅದರ ಸ್ಟಾಕ್ ಅಪ್‌ಡೇಟ್ ಮಾಡಿ.</p><p><a href="{{link}}">ಆಫರ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },

  // A vendor's verification status (pro-app.md §5). The status label is English (Comms).
  'network.status_changed': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}} Pro',
          body: 'आपकी सत्यापन स्थिति अब है: {{statusLabel}}।',
        },
        email: {
          subject: '{{brand.name}} Pro: आपकी सत्यापन स्थिति बदल गई है',
          body: '<p>आपकी सत्यापन स्थिति अब है: {{statusLabel}}।</p><p><a href="{{link}}">देखें इसका क्या मतलब है और आगे क्या करना है</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}} Pro',
          body: 'ನಿಮ್ಮ ಪರಿಶೀಲನಾ ಸ್ಥಿತಿ ಈಗ: {{statusLabel}}.',
        },
        email: {
          subject: '{{brand.name}} Pro: ನಿಮ್ಮ ಪರಿಶೀಲನಾ ಸ್ಥಿತಿ ಬದಲಾಗಿದೆ',
          body: '<p>ನಿಮ್ಮ ಪರಿಶೀಲನಾ ಸ್ಥಿತಿ ಈಗ: {{statusLabel}}.</p><p><a href="{{link}}">ಇದರ ಅರ್ಥವೇನು ಮತ್ತು ಮುಂದೆ ಏನು ಮಾಡಬೇಕು ಎಂದು ನೋಡಿ</a></p>',
        },
      },
    },
  },

  // A referral rewarded (growth.md §5). The reward's wording is English (Comms).
  'growth.referral_rewarded': {
    hi: {
      category: 'lifecycle',
      channels: {
        sms: {
          body: 'आपके {{brand.name}} रेफ़रल से आपको {{reward}} मिला है। यहाँ देखें: {{link}}',
        },
        email: {
          subject: '{{brand.name}}: आपके रेफ़रल से आपको {{reward}} मिला है',
          body: '<p>हमारे बारे में बताने के लिए धन्यवाद: आपके रेफ़रल से आपको {{reward}} मिला है।</p><p><a href="{{link}}">अपने रेफ़रल देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'lifecycle',
      channels: {
        sms: {
          body: 'ನಿಮ್ಮ {{brand.name}} ರೆಫರಲ್‌ನಿಂದ ನಿಮಗೆ {{reward}} ಸಿಕ್ಕಿದೆ. ಇಲ್ಲಿ ನೋಡಿ: {{link}}',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ರೆಫರಲ್‌ನಿಂದ ನಿಮಗೆ {{reward}} ಸಿಕ್ಕಿದೆ',
          body: '<p>ನಮ್ಮ ಬಗ್ಗೆ ತಿಳಿಸಿದ್ದಕ್ಕಾಗಿ ಧನ್ಯವಾದಗಳು: ನಿಮ್ಮ ರೆಫರಲ್‌ನಿಂದ ನಿಮಗೆ {{reward}} ಸಿಕ್ಕಿದೆ.</p><p><a href="{{link}}">ನಿಮ್ಮ ರೆಫರಲ್‌ಗಳನ್ನು ನೋಡಿ</a></p>',
        },
      },
    },
  },

  // Projects, to the customer and the vendor (projects.md §5, quote-comparison.md §5,
  // inspection-reports.md §5, project-home.md §5).
  'project.message': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपके प्रोजेक्ट के बारे में एक नया संदेश है।',
        },
        email: {
          subject: '{{brand.name}}: आपके प्रोजेक्ट के बारे में नया संदेश',
          body: '<p>आपके प्रोजेक्ट के बारे में एक नया संदेश है।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಕುರಿತು ಹೊಸ ಸಂದೇಶವಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಕುರಿತು ಹೊಸ ಸಂದೇಶ',
          body: '<p>ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಕುರಿತು ಹೊಸ ಸಂದೇಶವಿದೆ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.invited': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपको {{city}} में एक {{serviceCode}} प्रोजेक्ट पर कोटेशन देने के लिए आमंत्रित किया गया है।',
        },
        email: {
          subject: '{{brand.name}}: कोटेशन के लिए नया प्रोजेक्ट',
          body: '<p>आपको {{city}} में एक {{serviceCode}} प्रोजेक्ट पर कोटेशन देने के लिए आमंत्रित किया गया है।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{city}} ನಲ್ಲಿರುವ {{serviceCode}} ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಕೊಟೇಶನ್ ನೀಡಲು ನಿಮ್ಮನ್ನು ಆಹ್ವಾನಿಸಲಾಗಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಕೊಟೇಶನ್ ನೀಡಲು ಹೊಸ ಪ್ರಾಜೆಕ್ಟ್',
          body: '<p>{{city}} ನಲ್ಲಿರುವ {{serviceCode}} ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಕೊಟೇಶನ್ ನೀಡಲು ನಿಮ್ಮನ್ನು ಆಹ್ವಾನಿಸಲಾಗಿದೆ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.quote_received': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'एक ठेकेदार ने आपके प्रोजेक्ट के लिए कोटेशन भेजा है। कोटेशन की आमने-सामने तुलना करें।',
        },
        email: {
          subject: '{{brand.name}}: आपके प्रोजेक्ट के लिए नया कोटेशन',
          body: '<p>एक ठेकेदार ने आपके प्रोजेक्ट के लिए कोटेशन भेजा है। कोटेशन की आमने-सामने तुलना करें।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಗುತ್ತಿಗೆದಾರರೊಬ್ಬರು ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಕೊಟೇಶನ್ ಕಳುಹಿಸಿದ್ದಾರೆ. ಕೊಟೇಶನ್‌ಗಳನ್ನು ಅಕ್ಕಪಕ್ಕದಲ್ಲಿ ಹೋಲಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಹೊಸ ಕೊಟೇಶನ್',
          body: '<p>ಗುತ್ತಿಗೆದಾರರೊಬ್ಬರು ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಕೊಟೇಶನ್ ಕಳುಹಿಸಿದ್ದಾರೆ. ಕೊಟೇಶನ್‌ಗಳನ್ನು ಅಕ್ಕಪಕ್ಕದಲ್ಲಿ ಹೋಲಿಸಿ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.quote_returned': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'हमारी टीम ने आपका कोटेशन देखा और एक नोट के साथ वापस भेजा है। इसे पढ़ने के लिए प्रोजेक्ट खोलें, बदलाव करें और फिर से भेजें।',
        },
        email: {
          subject: '{{brand.name}}: आपके कोटेशन में बदलाव चाहिए',
          body: '<p>हमारी टीम ने आपका कोटेशन देखा और एक नोट के साथ वापस भेजा है। इसे पढ़ने के लिए प्रोजेक्ट खोलें, बदलाव करें और फिर से भेजें।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಮ್ಮ ತಂಡ ನಿಮ್ಮ ಕೊಟೇಶನ್ ನೋಡಿ ಒಂದು ಟಿಪ್ಪಣಿಯೊಂದಿಗೆ ಹಿಂದಿರುಗಿಸಿದೆ. ಅದನ್ನು ಓದಲು ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ, ಬದಲಾವಣೆ ಮಾಡಿ ಮತ್ತೆ ಕಳುಹಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಕೊಟೇಶನ್‌ನಲ್ಲಿ ಬದಲಾವಣೆ ಬೇಕು',
          body: '<p>ನಮ್ಮ ತಂಡ ನಿಮ್ಮ ಕೊಟೇಶನ್ ನೋಡಿ ಒಂದು ಟಿಪ್ಪಣಿಯೊಂದಿಗೆ ಹಿಂದಿರುಗಿಸಿದೆ. ಅದನ್ನು ಓದಲು ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ, ಬದಲಾವಣೆ ಮಾಡಿ ಮತ್ತೆ ಕಳುಹಿಸಿ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.quote_question': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ग्राहक ने आपके कोटेशन की एक लाइन के बारे में पूछा है। जवाब देने के लिए प्रोजेक्ट खोलें।',
        },
        email: {
          subject: '{{brand.name}}: आपके कोटेशन के बारे में एक सवाल',
          body: '<p>ग्राहक ने आपके कोटेशन की एक लाइन के बारे में पूछा है। जवाब देने के लिए प्रोजेक्ट खोलें।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಗ್ರಾಹಕರು ನಿಮ್ಮ ಕೊಟೇಶನ್‌ನ ಒಂದು ಸಾಲಿನ ಬಗ್ಗೆ ಕೇಳಿದ್ದಾರೆ. ಉತ್ತರಿಸಲು ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಕೊಟೇಶನ್ ಕುರಿತು ಒಂದು ಪ್ರಶ್ನೆ',
          body: '<p>ಗ್ರಾಹಕರು ನಿಮ್ಮ ಕೊಟೇಶನ್‌ನ ಒಂದು ಸಾಲಿನ ಬಗ್ಗೆ ಕೇಳಿದ್ದಾರೆ. ಉತ್ತರಿಸಲು ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.quote_answer': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'एक ठेकेदार ने अपने कोटेशन के बारे में आपके सवाल का जवाब दिया है। इसे पढ़ने के लिए तुलना खोलें।',
        },
        email: {
          subject: '{{brand.name}}: ठेकेदार ने आपके सवाल का जवाब दिया',
          body: '<p>एक ठेकेदार ने अपने कोटेशन के बारे में आपके सवाल का जवाब दिया है। इसे पढ़ने के लिए तुलना खोलें।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಗುತ್ತಿಗೆದಾರರೊಬ್ಬರು ತಮ್ಮ ಕೊಟೇಶನ್ ಕುರಿತ ನಿಮ್ಮ ಪ್ರಶ್ನೆಗೆ ಉತ್ತರಿಸಿದ್ದಾರೆ. ಅದನ್ನು ಓದಲು ಹೋಲಿಕೆಯನ್ನು ತೆರೆಯಿರಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಗುತ್ತಿಗೆದಾರರು ನಿಮ್ಮ ಪ್ರಶ್ನೆಗೆ ಉತ್ತರಿಸಿದ್ದಾರೆ',
          body: '<p>ಗುತ್ತಿಗೆದಾರರೊಬ್ಬರು ತಮ್ಮ ಕೊಟೇಶನ್ ಕುರಿತ ನಿಮ್ಮ ಪ್ರಶ್ನೆಗೆ ಉತ್ತರಿಸಿದ್ದಾರೆ. ಅದನ್ನು ಓದಲು ಹೋಲಿಕೆಯನ್ನು ತೆರೆಯಿರಿ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.contract_ready': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपके प्रोजेक्ट का अनुबंध समीक्षा के लिए तैयार है।',
        },
        email: {
          subject: '{{brand.name}}: अनुबंध तैयार है',
          body: '<p>आपके प्रोजेक्ट का अनुबंध समीक्षा के लिए तैयार है।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ನ ಒಪ್ಪಂದ ಪರಿಶೀಲನೆಗೆ ಸಿದ್ಧವಾಗಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಒಪ್ಪಂದ ಸಿದ್ಧವಾಗಿದೆ',
          body: '<p>ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ನ ಒಪ್ಪಂದ ಪರಿಶೀಲನೆಗೆ ಸಿದ್ಧವಾಗಿದೆ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.inspection_report_ready': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपकी साइट के निरीक्षण की रिपोर्ट तैयार है: हमने कौन-से कमरे नापे, हमें क्या मिला और हम क्या सुझाते हैं।',
        },
        email: {
          subject: '{{brand.name}}: आपकी निरीक्षण रिपोर्ट तैयार है',
          body: '<p>आपकी साइट के निरीक्षण की रिपोर्ट तैयार है: हमने कौन-से कमरे नापे, हमें क्या मिला और हम क्या सुझाते हैं।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಸೈಟ್ ತಪಾಸಣೆಯ ವರದಿ ಸಿದ್ಧವಾಗಿದೆ: ನಾವು ಅಳತೆ ಮಾಡಿದ ಕೊಠಡಿಗಳು, ನಮಗೆ ಕಂಡದ್ದು ಮತ್ತು ನಮ್ಮ ಶಿಫಾರಸುಗಳು.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ತಪಾಸಣಾ ವರದಿ ಸಿದ್ಧವಾಗಿದೆ',
          body: '<p>ನಿಮ್ಮ ಸೈಟ್ ತಪಾಸಣೆಯ ವರದಿ ಸಿದ್ಧವಾಗಿದೆ: ನಾವು ಅಳತೆ ಮಾಡಿದ ಕೊಠಡಿಗಳು, ನಮಗೆ ಕಂಡದ್ದು ಮತ್ತು ನಮ್ಮ ಶಿಫಾರಸುಗಳು.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.milestone_completed': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपके ठेकेदार ने एक माइलस्टोन पूरा होने का निशान लगाया है। {{datetime autoReleaseAt}} से पहले काम जाँचें और मंज़ूर करें, या समस्या बताएँ; उसके बाद भुगतान अपने आप ठेकेदार को चला जाएगा।',
        },
        email: {
          subject: '{{brand.name}}: एक माइलस्टोन आपकी मंज़ूरी के लिए तैयार है',
          body: '<p>आपके ठेकेदार ने एक माइलस्टोन पूरा होने का निशान लगाया है। {{datetime autoReleaseAt}} से पहले काम जाँचें और मंज़ूर करें, या समस्या बताएँ; उसके बाद भुगतान अपने आप ठेकेदार को चला जाएगा।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ಒಂದು ಹಂತ ಮುಗಿದಿದೆ ಎಂದು ಗುರುತಿಸಿದ್ದಾರೆ. {{datetime autoReleaseAt}} ಕ್ಕಿಂತ ಮೊದಲು ಕೆಲಸವನ್ನು ಪರಿಶೀಲಿಸಿ ಅನುಮೋದಿಸಿ, ಅಥವಾ ಸಮಸ್ಯೆಯನ್ನು ತಿಳಿಸಿ; ಅದರ ನಂತರ ಪಾವತಿ ತಾನಾಗಿಯೇ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಹೋಗುತ್ತದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಒಂದು ಹಂತ ನಿಮ್ಮ ಅನುಮೋದನೆಗೆ ಸಿದ್ಧವಾಗಿದೆ',
          body: '<p>ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ಒಂದು ಹಂತ ಮುಗಿದಿದೆ ಎಂದು ಗುರುತಿಸಿದ್ದಾರೆ. {{datetime autoReleaseAt}} ಕ್ಕಿಂತ ಮೊದಲು ಕೆಲಸವನ್ನು ಪರಿಶೀಲಿಸಿ ಅನುಮೋದಿಸಿ, ಅಥವಾ ಸಮಸ್ಯೆಯನ್ನು ತಿಳಿಸಿ; ಅದರ ನಂತರ ಪಾವತಿ ತಾನಾಗಿಯೇ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಹೋಗುತ್ತದೆ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.change_proposed': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपके ठेकेदार ने काम और उसकी कीमत में बदलाव का प्रस्ताव दिया है। इसकी समीक्षा करें और इसे स्वीकार या अस्वीकार करें।',
        },
        email: {
          subject: '{{brand.name}}: आपके प्रोजेक्ट में एक बदलाव',
          body: '<p>आपके ठेकेदार ने काम और उसकी कीमत में बदलाव का प्रस्ताव दिया है। इसकी समीक्षा करें और इसे स्वीकार या अस्वीकार करें।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ಕೆಲಸ ಮತ್ತು ಅದರ ಬೆಲೆಯಲ್ಲಿ ಬದಲಾವಣೆಯನ್ನು ಪ್ರಸ್ತಾಪಿಸಿದ್ದಾರೆ. ಅದನ್ನು ಪರಿಶೀಲಿಸಿ ಸ್ವೀಕರಿಸಿ ಅಥವಾ ತಿರಸ್ಕರಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ನಲ್ಲಿ ಒಂದು ಬದಲಾವಣೆ',
          body: '<p>ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ಕೆಲಸ ಮತ್ತು ಅದರ ಬೆಲೆಯಲ್ಲಿ ಬದಲಾವಣೆಯನ್ನು ಪ್ರಸ್ತಾಪಿಸಿದ್ದಾರೆ. ಅದನ್ನು ಪರಿಶೀಲಿಸಿ ಸ್ವೀಕರಿಸಿ ಅಥವಾ ತಿರಸ್ಕರಿಸಿ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  // Project lifecycle (TP-09): completion, the review reminder, cancellation and issues, to the
  // customer and the vendor; and an issue on a quick job, to its vendor.
  'job.issue_raised': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ग्राहक ने आपके पूरे किए गए एक काम पर समस्या बताई है। हमारी टीम के जाँच करके फ़ैसला करने तक इसका भुगतान रोका गया है; हम आपसे संपर्क करेंगे।',
        },
        email: {
          subject: '{{brand.name}}: आपके काम पर एक समस्या',
          body: '<p>ग्राहक ने आपके पूरे किए गए एक काम पर समस्या बताई है। हमारी टीम के जाँच करके फ़ैसला करने तक इसका भुगतान रोका गया है; हम आपसे संपर्क करेंगे।</p><p><a href="{{link}}">काम देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನೀವು ಮುಗಿಸಿದ ಒಂದು ಕೆಲಸದ ಬಗ್ಗೆ ಗ್ರಾಹಕರು ಸಮಸ್ಯೆಯನ್ನು ತಿಳಿಸಿದ್ದಾರೆ. ನಮ್ಮ ತಂಡ ಪರಿಶೀಲಿಸಿ ನಿರ್ಧರಿಸುವವರೆಗೆ ಅದರ ಪಾವತಿಯನ್ನು ತಡೆಹಿಡಿಯಲಾಗಿದೆ; ನಾವು ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸುತ್ತೇವೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಕೆಲಸದ ಮೇಲೆ ಒಂದು ಸಮಸ್ಯೆ',
          body: '<p>ನೀವು ಮುಗಿಸಿದ ಒಂದು ಕೆಲಸದ ಬಗ್ಗೆ ಗ್ರಾಹಕರು ಸಮಸ್ಯೆಯನ್ನು ತಿಳಿಸಿದ್ದಾರೆ. ನಮ್ಮ ತಂಡ ಪರಿಶೀಲಿಸಿ ನಿರ್ಧರಿಸುವವರೆಗೆ ಅದರ ಪಾವತಿಯನ್ನು ತಡೆಹಿಡಿಯಲಾಗಿದೆ; ನಾವು ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸುತ್ತೇವೆ.</p><p><a href="{{link}}">ಕೆಲಸವನ್ನು ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.completed': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपका प्रोजेक्ट पूरा हो गया है: हैंडओवर पूरा हो गया है और आपके ठेकेदार को भुगतान कर दिया गया है। काम कैसा रहा? एक छोटी समीक्षा दूसरे ग्राहकों को चुनने में मदद करती है, और आप हमें यह भी बता सकते हैं कि हमारी सेवा कैसी रही।',
        },
        email: {
          subject: '{{brand.name}}: आपका प्रोजेक्ट पूरा हो गया है',
          body: '<p>आपका प्रोजेक्ट पूरा हो गया है: हैंडओवर पूरा हो गया है और आपके ठेकेदार को भुगतान कर दिया गया है। काम कैसा रहा? एक छोटी समीक्षा दूसरे ग्राहकों को चुनने में मदद करती है, और आप हमें यह भी बता सकते हैं कि हमारी सेवा कैसी रही।</p><p><a href="{{link}}">समीक्षा लिखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಪೂರ್ಣಗೊಂಡಿದೆ: ಹಸ್ತಾಂತರ ಪೂರ್ಣಗೊಂಡಿದೆ ಮತ್ತು ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಪಾವತಿ ಮಾಡಲಾಗಿದೆ. ಕೆಲಸ ಹೇಗಿತ್ತು? ಒಂದು ಚಿಕ್ಕ ವಿಮರ್ಶೆ ಇತರ ಗ್ರಾಹಕರಿಗೆ ಆಯ್ಕೆ ಮಾಡಲು ಸಹಾಯ ಮಾಡುತ್ತದೆ, ಮತ್ತು ನಮ್ಮ ಸೇವೆ ಹೇಗಿತ್ತು ಎಂದೂ ನೀವು ತಿಳಿಸಬಹುದು.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಪೂರ್ಣಗೊಂಡಿದೆ',
          body: '<p>ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಪೂರ್ಣಗೊಂಡಿದೆ: ಹಸ್ತಾಂತರ ಪೂರ್ಣಗೊಂಡಿದೆ ಮತ್ತು ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಪಾವತಿ ಮಾಡಲಾಗಿದೆ. ಕೆಲಸ ಹೇಗಿತ್ತು? ಒಂದು ಚಿಕ್ಕ ವಿಮರ್ಶೆ ಇತರ ಗ್ರಾಹಕರಿಗೆ ಆಯ್ಕೆ ಮಾಡಲು ಸಹಾಯ ಮಾಡುತ್ತದೆ, ಮತ್ತು ನಮ್ಮ ಸೇವೆ ಹೇಗಿತ್ತು ಎಂದೂ ನೀವು ತಿಳಿಸಬಹುದು.</p><p><a href="{{link}}">ವಿಮರ್ಶೆ ಬರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.completed_vendor': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'प्रोजेक्ट पूरा हो गया है: हैंडओवर पूरा हो गया है और इसका आख़िरी भुगतान आपको जारी कर दिया गया है। हमें बताएँ कि ग्राहक के साथ काम करना कैसा रहा, और हमारी सेवा कैसी रही।',
        },
        email: {
          subject: '{{brand.name}}: प्रोजेक्ट पूरा हुआ',
          body: '<p>प्रोजेक्ट पूरा हो गया है: हैंडओवर पूरा हो गया है और इसका आख़िरी भुगतान आपको जारी कर दिया गया है। हमें बताएँ कि ग्राहक के साथ काम करना कैसा रहा, और हमारी सेवा कैसी रही।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಪ್ರಾಜೆಕ್ಟ್ ಪೂರ್ಣಗೊಂಡಿದೆ: ಹಸ್ತಾಂತರ ಪೂರ್ಣಗೊಂಡಿದೆ ಮತ್ತು ಅದರ ಕೊನೆಯ ಪಾವತಿಯನ್ನು ನಿಮಗೆ ಬಿಡುಗಡೆ ಮಾಡಲಾಗಿದೆ. ಗ್ರಾಹಕರೊಂದಿಗೆ ಕೆಲಸ ಮಾಡಿದ ಅನುಭವ ಹೇಗಿತ್ತು ಮತ್ತು ನಮ್ಮ ಸೇವೆ ಹೇಗಿತ್ತು ಎಂದು ನಮಗೆ ತಿಳಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಪ್ರಾಜೆಕ್ಟ್ ಪೂರ್ಣಗೊಂಡಿದೆ',
          body: '<p>ಪ್ರಾಜೆಕ್ಟ್ ಪೂರ್ಣಗೊಂಡಿದೆ: ಹಸ್ತಾಂತರ ಪೂರ್ಣಗೊಂಡಿದೆ ಮತ್ತು ಅದರ ಕೊನೆಯ ಪಾವತಿಯನ್ನು ನಿಮಗೆ ಬಿಡುಗಡೆ ಮಾಡಲಾಗಿದೆ. ಗ್ರಾಹಕರೊಂದಿಗೆ ಕೆಲಸ ಮಾಡಿದ ಅನುಭವ ಹೇಗಿತ್ತು ಮತ್ತು ನಮ್ಮ ಸೇವೆ ಹೇಗಿತ್ತು ಎಂದು ನಮಗೆ ತಿಳಿಸಿ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  // A building permit's reminder (permits.md PM6, TX-02).
  'project.schedule_slipped': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपके ठेकेदार की समय-सारणी अब काम के {{forecastFinish}} को पूरा होने का अनुमान दिखाती है, जो योजना की {{baselineFinish}} से {{slipDays}} कार्य-दिवस बाद है।{{#if agreedOn}} आपने जो पूर्णता तिथि तय की थी, वह {{agreedOn}} है।{{/if}} आपका प्रोजेक्ट पेज बताता है कि काम कहाँ तक पहुँचा है।',
        },
        email: {
          subject: '{{brand.name}}: आपके प्रोजेक्ट में देरी हो रही है',
          body: '<p>आपके ठेकेदार की समय-सारणी अब काम के {{forecastFinish}} को पूरा होने का अनुमान दिखाती है, जो योजना की {{baselineFinish}} से {{slipDays}} कार्य-दिवस बाद है।{{#if agreedOn}} आपने जो पूर्णता तिथि तय की थी, वह {{agreedOn}} है।{{/if}} आपका प्रोजेक्ट पेज बताता है कि काम कहाँ तक पहुँचा है।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರ ವೇಳಾಪಟ್ಟಿ ಈಗ ಕೆಲಸ {{forecastFinish}} ರಂದು ಮುಗಿಯುವ ಅಂದಾಜು ತೋರಿಸುತ್ತದೆ, ಇದು ಯೋಜನೆಯ {{baselineFinish}} ಗಿಂತ {{slipDays}} ಕೆಲಸದ ದಿನಗಳ ನಂತರ.{{#if agreedOn}} ನೀವು ಒಪ್ಪಿದ ಪೂರ್ಣಗೊಳ್ಳುವ ದಿನಾಂಕ {{agreedOn}}.{{/if}} ಕೆಲಸ ಎಲ್ಲಿದೆ ಎಂಬುದನ್ನು ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಪುಟ ತೋರಿಸುತ್ತದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ತಡವಾಗುತ್ತಿದೆ',
          body: '<p>ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರ ವೇಳಾಪಟ್ಟಿ ಈಗ ಕೆಲಸ {{forecastFinish}} ರಂದು ಮುಗಿಯುವ ಅಂದಾಜು ತೋರಿಸುತ್ತದೆ, ಇದು ಯೋಜನೆಯ {{baselineFinish}} ಗಿಂತ {{slipDays}} ಕೆಲಸದ ದಿನಗಳ ನಂತರ.{{#if agreedOn}} ನೀವು ಒಪ್ಪಿದ ಪೂರ್ಣಗೊಳ್ಳುವ ದಿನಾಂಕ {{agreedOn}}.{{/if}} ಕೆಲಸ ಎಲ್ಲಿದೆ ಎಂಬುದನ್ನು ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಪುಟ ತೋರಿಸುತ್ತದೆ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.schedule_slipped_vendor': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'समय-सारणी अब इस प्रोजेक्ट के {{forecastFinish}} को पूरा होने का अनुमान दिखाती है, जो बेसलाइन की {{baselineFinish}} से {{slipDays}} कार्य-दिवस बाद है।{{#if agreedOn}} ग्राहक के साथ तय पूर्णता तिथि {{agreedOn}} है।{{/if}} ग्राहक को बता दिया गया है; प्रगति दर्ज करें या ग्राहक के कारण हुई रुकावट दर्ज करें।',
        },
        email: {
          subject: '{{brand.name}}: एक प्रोजेक्ट में देरी हो रही है',
          body: '<p>समय-सारणी अब इस प्रोजेक्ट के {{forecastFinish}} को पूरा होने का अनुमान दिखाती है, जो बेसलाइन की {{baselineFinish}} से {{slipDays}} कार्य-दिवस बाद है।{{#if agreedOn}} ग्राहक के साथ तय पूर्णता तिथि {{agreedOn}} है।{{/if}} ग्राहक को बता दिया गया है; प्रगति दर्ज करें या ग्राहक के कारण हुई रुकावट दर्ज करें।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ವೇಳಾಪಟ್ಟಿ ಈಗ ಈ ಪ್ರಾಜೆಕ್ಟ್ {{forecastFinish}} ರಂದು ಮುಗಿಯುವ ಅಂದಾಜು ತೋರಿಸುತ್ತದೆ, ಇದು ಬೇಸ್‌ಲೈನ್‌ನ {{baselineFinish}} ಗಿಂತ {{slipDays}} ಕೆಲಸದ ದಿನಗಳ ನಂತರ.{{#if agreedOn}} ಗ್ರಾಹಕರೊಂದಿಗೆ ಒಪ್ಪಿದ ಪೂರ್ಣಗೊಳ್ಳುವ ದಿನಾಂಕ {{agreedOn}}.{{/if}} ಗ್ರಾಹಕರಿಗೆ ತಿಳಿಸಲಾಗಿದೆ; ಪ್ರಗತಿಯನ್ನು ದಾಖಲಿಸಿ ಅಥವಾ ಗ್ರಾಹಕರಿಂದ ಆದ ತಡೆಯನ್ನು ದಾಖಲಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಒಂದು ಪ್ರಾಜೆಕ್ಟ್ ತಡವಾಗುತ್ತಿದೆ',
          body: '<p>ವೇಳಾಪಟ್ಟಿ ಈಗ ಈ ಪ್ರಾಜೆಕ್ಟ್ {{forecastFinish}} ರಂದು ಮುಗಿಯುವ ಅಂದಾಜು ತೋರಿಸುತ್ತದೆ, ಇದು ಬೇಸ್‌ಲೈನ್‌ನ {{baselineFinish}} ಗಿಂತ {{slipDays}} ಕೆಲಸದ ದಿನಗಳ ನಂತರ.{{#if agreedOn}} ಗ್ರಾಹಕರೊಂದಿಗೆ ಒಪ್ಪಿದ ಪೂರ್ಣಗೊಳ್ಳುವ ದಿನಾಂಕ {{agreedOn}}.{{/if}} ಗ್ರಾಹಕರಿಗೆ ತಿಳಿಸಲಾಗಿದೆ; ಪ್ರಗತಿಯನ್ನು ದಾಖಲಿಸಿ ಅಥವಾ ಗ್ರಾಹಕರಿಂದ ಆದ ತಡೆಯನ್ನು ದಾಖಲಿಸಿ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.safety_incident_vendor': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{#if nearMiss}}एक बाल-बाल बची दुर्घटना{{else}}एक दुर्घटना{{/if}} {{occurredOn}} को आपकी एक साइट पर दर्ज हुई{{#if fatal}}, और वह घातक थी{{/if}}। प्रोजेक्ट के सुरक्षा पेज पर देखें कि क्या हुआ और क्या कदम उठाए गए।',
        },
        email: {
          subject: '{{brand.name}}: एक साइट पर सुरक्षा घटना',
          body: '<p>{{#if nearMiss}}एक बाल-बाल बची दुर्घटना{{else}}एक दुर्घटना{{/if}} {{occurredOn}} को आपकी एक साइट पर दर्ज हुई{{#if fatal}}, और वह घातक थी{{/if}}। प्रोजेक्ट के सुरक्षा पेज पर देखें कि क्या हुआ और क्या कदम उठाए गए।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{#if nearMiss}}ಒಂದು ಸ್ವಲ್ಪದರಲ್ಲಿ ತಪ್ಪಿದ ಅಪಘಾತ{{else}}ಒಂದು ಅಪಘಾತ{{/if}} {{occurredOn}} ರಂದು ನಿಮ್ಮ ಒಂದು ಸೈಟ್‌ನಲ್ಲಿ ದಾಖಲಾಗಿದೆ{{#if fatal}}, ಮತ್ತು ಅದು ಮಾರಣಾಂತಿಕವಾಗಿತ್ತು{{/if}}. ಏನಾಯಿತು ಮತ್ತು ತೆಗೆದುಕೊಂಡ ಕ್ರಮಗಳನ್ನು ಯೋಜನೆಯ ಸುರಕ್ಷತಾ ಪುಟದಲ್ಲಿ ನೋಡಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಒಂದು ಸೈಟ್‌ನಲ್ಲಿ ಸುರಕ್ಷತಾ ಘಟನೆ',
          body: '<p>{{#if nearMiss}}ಒಂದು ಸ್ವಲ್ಪದರಲ್ಲಿ ತಪ್ಪಿದ ಅಪಘಾತ{{else}}ಒಂದು ಅಪಘಾತ{{/if}} {{occurredOn}} ರಂದು ನಿಮ್ಮ ಒಂದು ಸೈಟ್‌ನಲ್ಲಿ ದಾಖಲಾಗಿದೆ{{#if fatal}}, ಮತ್ತು ಅದು ಮಾರಣಾಂತಿಕವಾಗಿತ್ತು{{/if}}. ಏನಾಯಿತು ಮತ್ತು ತೆಗೆದುಕೊಂಡ ಕ್ರಮಗಳನ್ನು ಯೋಜನೆಯ ಸುರಕ್ಷತಾ ಪುಟದಲ್ಲಿ ನೋಡಿ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.permit_reminder_vendor': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{#if expiry}}आपके प्रोजेक्ट पर {{permitName}} की मंज़ूरी {{on}} तक मान्य है{{#if daysLeft}}, यानी अब से {{daysLeft}} दिन{{/if}}। इसके नवीनीकरण की योजना समय पर बनाएँ।{{else}}आपके प्रोजेक्ट पर {{permitName}} की अंतिम तिथि {{on}} है{{#if daysLeft}}, यानी अब से {{daysLeft}} दिन{{else}}, यानी आज{{/if}}। इसके दस्तावेज़ और इसे कौन दाखिल करेगा, जाँच लें।{{/if}}',
        },
        email: {
          subject: '{{brand.name}}: एक परमिट पर ध्यान देने की ज़रूरत है',
          body: '<p>{{#if expiry}}आपके प्रोजेक्ट पर {{permitName}} की मंज़ूरी {{on}} तक मान्य है{{#if daysLeft}}, यानी अब से {{daysLeft}} दिन{{/if}}। इसके नवीनीकरण की योजना समय पर बनाएँ।{{else}}आपके प्रोजेक्ट पर {{permitName}} की अंतिम तिथि {{on}} है{{#if daysLeft}}, यानी अब से {{daysLeft}} दिन{{else}}, यानी आज{{/if}}। इसके दस्तावेज़ और इसे कौन दाखिल करेगा, जाँच लें।{{/if}}</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{#if expiry}}ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ನಲ್ಲಿ {{permitName}} ಅನುಮೋದನೆ {{on}} ವರೆಗೆ ಮಾನ್ಯವಾಗಿದೆ{{#if daysLeft}}, ಅಂದರೆ ಇನ್ನು {{daysLeft}} ದಿನಗಳು{{/if}}. ಅದರ ನವೀಕರಣವನ್ನು ಸಮಯಕ್ಕೆ ಯೋಜಿಸಿ.{{else}}ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ನಲ್ಲಿ {{permitName}} ಗೆ ಕೊನೆಯ ದಿನಾಂಕ {{on}}{{#if daysLeft}}, ಅಂದರೆ ಇನ್ನು {{daysLeft}} ದಿನಗಳು{{else}}, ಅಂದರೆ ಇಂದು{{/if}}. ಅದರ ದಾಖಲೆಗಳನ್ನು ಮತ್ತು ಅದನ್ನು ಯಾರು ಸಲ್ಲಿಸುತ್ತಾರೆ ಎಂಬುದನ್ನು ಪರಿಶೀಲಿಸಿ.{{/if}}',
        },
        email: {
          subject: '{{brand.name}}: ಒಂದು ಪರವಾನಗಿಗೆ ಗಮನ ಬೇಕು',
          body: '<p>{{#if expiry}}ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ನಲ್ಲಿ {{permitName}} ಅನುಮೋದನೆ {{on}} ವರೆಗೆ ಮಾನ್ಯವಾಗಿದೆ{{#if daysLeft}}, ಅಂದರೆ ಇನ್ನು {{daysLeft}} ದಿನಗಳು{{/if}}. ಅದರ ನವೀಕರಣವನ್ನು ಸಮಯಕ್ಕೆ ಯೋಜಿಸಿ.{{else}}ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ನಲ್ಲಿ {{permitName}} ಗೆ ಕೊನೆಯ ದಿನಾಂಕ {{on}}{{#if daysLeft}}, ಅಂದರೆ ಇನ್ನು {{daysLeft}} ದಿನಗಳು{{else}}, ಅಂದರೆ ಇಂದು{{/if}}. ಅದರ ದಾಖಲೆಗಳನ್ನು ಮತ್ತು ಅದನ್ನು ಯಾರು ಸಲ್ಲಿಸುತ್ತಾರೆ ಎಂಬುದನ್ನು ಪರಿಶೀಲಿಸಿ.{{/if}}</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.permit_reminder': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{#if expiry}}आपके घर के लिए {{permitName}} की मंज़ूरी {{on}} तक मान्य है{{#if daysLeft}}, यानी अब से {{daysLeft}} दिन{{/if}}।{{else}}{{permitName}}, जिसे आप स्वयं दाखिल करते हैं, की अंतिम तिथि {{on}} है{{#if daysLeft}}, यानी अब से {{daysLeft}} दिन{{else}}, यानी आज{{/if}}। आपके ठेकेदार की सूची में इसके लिए ज़रूरी दस्तावेज़ दिए गए हैं।{{/if}}',
        },
        email: {
          subject: '{{brand.name}}: आपके घर के लिए एक परमिट',
          body: '<p>{{#if expiry}}आपके घर के लिए {{permitName}} की मंज़ूरी {{on}} तक मान्य है{{#if daysLeft}}, यानी अब से {{daysLeft}} दिन{{/if}}।{{else}}{{permitName}}, जिसे आप स्वयं दाखिल करते हैं, की अंतिम तिथि {{on}} है{{#if daysLeft}}, यानी अब से {{daysLeft}} दिन{{else}}, यानी आज{{/if}}। आपके ठेकेदार की सूची में इसके लिए ज़रूरी दस्तावेज़ दिए गए हैं।{{/if}}</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{#if expiry}}ನಿಮ್ಮ ಮನೆಗಾಗಿ {{permitName}} ಅನುಮೋದನೆ {{on}} ವರೆಗೆ ಮಾನ್ಯವಾಗಿದೆ{{#if daysLeft}}, ಅಂದರೆ ಇನ್ನು {{daysLeft}} ದಿನಗಳು{{/if}}.{{else}}ನೀವೇ ಸಲ್ಲಿಸುವ {{permitName}} ಗೆ ಕೊನೆಯ ದಿನಾಂಕ {{on}}{{#if daysLeft}}, ಅಂದರೆ ಇನ್ನು {{daysLeft}} ದಿನಗಳು{{else}}, ಅಂದರೆ ಇಂದು{{/if}}. ಅದಕ್ಕೆ ಬೇಕಾದ ದಾಖಲೆಗಳು ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರ ಪಟ್ಟಿಯಲ್ಲಿವೆ.{{/if}}',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಮನೆಗೆ ಒಂದು ಪರವಾನಗಿ',
          body: '<p>{{#if expiry}}ನಿಮ್ಮ ಮನೆಗಾಗಿ {{permitName}} ಅನುಮೋದನೆ {{on}} ವರೆಗೆ ಮಾನ್ಯವಾಗಿದೆ{{#if daysLeft}}, ಅಂದರೆ ಇನ್ನು {{daysLeft}} ದಿನಗಳು{{/if}}.{{else}}ನೀವೇ ಸಲ್ಲಿಸುವ {{permitName}} ಗೆ ಕೊನೆಯ ದಿನಾಂಕ {{on}}{{#if daysLeft}}, ಅಂದರೆ ಇನ್ನು {{daysLeft}} ದಿನಗಳು{{else}}, ಅಂದರೆ ಇಂದು{{/if}}. ಅದಕ್ಕೆ ಬೇಕಾದ ದಾಖಲೆಗಳು ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರ ಪಟ್ಟಿಯಲ್ಲಿವೆ.{{/if}}</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.review_reminder': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपका प्रोजेक्ट कुछ दिन पहले पूरा हुआ था। अगर आपके पास एक पल हो, तो काम की एक छोटी समीक्षा दूसरे ग्राहकों को चुनने में मदद करती है।',
        },
        email: {
          subject: '{{brand.name}}: आपका प्रोजेक्ट कैसा रहा?',
          body: '<p>आपका प्रोजेक्ट कुछ दिन पहले पूरा हुआ था। अगर आपके पास एक पल हो, तो काम की एक छोटी समीक्षा दूसरे ग्राहकों को चुनने में मदद करती है।</p><p><a href="{{link}}">समीक्षा लिखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಕೆಲವು ದಿನಗಳ ಹಿಂದೆ ಪೂರ್ಣಗೊಂಡಿದೆ. ನಿಮಗೆ ಸ್ವಲ್ಪ ಸಮಯವಿದ್ದರೆ, ಕೆಲಸದ ಒಂದು ಚಿಕ್ಕ ವಿಮರ್ಶೆ ಇತರ ಗ್ರಾಹಕರಿಗೆ ಆಯ್ಕೆ ಮಾಡಲು ಸಹಾಯ ಮಾಡುತ್ತದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಹೇಗಿತ್ತು?',
          body: '<p>ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಕೆಲವು ದಿನಗಳ ಹಿಂದೆ ಪೂರ್ಣಗೊಂಡಿದೆ. ನಿಮಗೆ ಸ್ವಲ್ಪ ಸಮಯವಿದ್ದರೆ, ಕೆಲಸದ ಒಂದು ಚಿಕ್ಕ ವಿಮರ್ಶೆ ಇತರ ಗ್ರಾಹಕರಿಗೆ ಆಯ್ಕೆ ಮಾಡಲು ಸಹಾಯ ಮಾಡುತ್ತದೆ.</p><p><a href="{{link}}">ವಿಮರ್ಶೆ ಬರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.cancelled': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'हमारी टीम ने आपका प्रोजेक्ट रद्द कर दिया है।{{#if refunding}} जिस काम का भुगतान अभी जारी नहीं हुआ है, उसके लिए रोका गया पैसा उसी जगह वापस जाएगा जहाँ से आया था; हर रिफ़ंड शुरू होने पर आपको बताया जाएगा।{{/if}}',
        },
        email: {
          subject: '{{brand.name}}: प्रोजेक्ट रद्द हो गया',
          body: '<p>हमारी टीम ने आपका प्रोजेक्ट रद्द कर दिया है।{{#if refunding}} जिस काम का भुगतान अभी जारी नहीं हुआ है, उसके लिए रोका गया पैसा उसी जगह वापस जाएगा जहाँ से आया था; हर रिफ़ंड शुरू होने पर आपको बताया जाएगा।{{/if}}</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಮ್ಮ ತಂಡ ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಅನ್ನು ರದ್ದುಗೊಳಿಸಿದೆ.{{#if refunding}} ಇನ್ನೂ ಪಾವತಿಸದ ಕೆಲಸಕ್ಕಾಗಿ ತಡೆಹಿಡಿದ ಹಣ ಅದು ಬಂದ ಮೂಲಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತದೆ; ಪ್ರತಿ ಮರುಪಾವತಿ ಪ್ರಾರಂಭವಾದಾಗ ನಿಮಗೆ ತಿಳಿಸಲಾಗುತ್ತದೆ.{{/if}}',
        },
        email: {
          subject: '{{brand.name}}: ಪ್ರಾಜೆಕ್ಟ್ ರದ್ದಾಗಿದೆ',
          body: '<p>ನಮ್ಮ ತಂಡ ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಅನ್ನು ರದ್ದುಗೊಳಿಸಿದೆ.{{#if refunding}} ಇನ್ನೂ ಪಾವತಿಸದ ಕೆಲಸಕ್ಕಾಗಿ ತಡೆಹಿಡಿದ ಹಣ ಅದು ಬಂದ ಮೂಲಕ್ಕೆ ಹಿಂತಿರುಗುತ್ತದೆ; ಪ್ರತಿ ಮರುಪಾವತಿ ಪ್ರಾರಂಭವಾದಾಗ ನಿಮಗೆ ತಿಳಿಸಲಾಗುತ್ತದೆ.{{/if}}</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.cancelled_vendor': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'जिस प्रोजेक्ट का अनुबंध आपके साथ था, वह रद्द कर दिया गया है। आपको पहले जारी किए गए भुगतानों पर इसका कोई असर नहीं पड़ता। प्रोजेक्ट की स्थिति देखने के लिए उसे खोलें।',
        },
        email: {
          subject: '{{brand.name}}: प्रोजेक्ट रद्द हो गया',
          body: '<p>जिस प्रोजेक्ट का अनुबंध आपके साथ था, वह रद्द कर दिया गया है। आपको पहले जारी किए गए भुगतानों पर इसका कोई असर नहीं पड़ता। प्रोजेक्ट की स्थिति देखने के लिए उसे खोलें।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮೊಂದಿಗೆ ಒಪ್ಪಂದವಾಗಿದ್ದ ಒಂದು ಪ್ರಾಜೆಕ್ಟ್ ರದ್ದಾಗಿದೆ. ನಿಮಗೆ ಈಗಾಗಲೇ ಬಿಡುಗಡೆಯಾದ ಪಾವತಿಗಳ ಮೇಲೆ ಇದರಿಂದ ಯಾವುದೇ ಪರಿಣಾಮವಿಲ್ಲ. ಅದರ ಸ್ಥಿತಿಯನ್ನು ನೋಡಲು ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಪ್ರಾಜೆಕ್ಟ್ ರದ್ದಾಗಿದೆ',
          body: '<p>ನಿಮ್ಮೊಂದಿಗೆ ಒಪ್ಪಂದವಾಗಿದ್ದ ಒಂದು ಪ್ರಾಜೆಕ್ಟ್ ರದ್ದಾಗಿದೆ. ನಿಮಗೆ ಈಗಾಗಲೇ ಬಿಡುಗಡೆಯಾದ ಪಾವತಿಗಳ ಮೇಲೆ ಇದರಿಂದ ಯಾವುದೇ ಪರಿಣಾಮವಿಲ್ಲ. ಅದರ ಸ್ಥಿತಿಯನ್ನು ನೋಡಲು ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.issue_raised': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ग्राहक ने उस माइलस्टोन पर समस्या बताई है जिसे आपने पूरा होने का निशान लगाया था। हमारी टीम के जाँच करके फ़ैसला करने तक इसका भुगतान रोका गया है; हम आपसे संपर्क करेंगे।',
        },
        email: {
          subject: '{{brand.name}}: एक माइलस्टोन पर समस्या',
          body: '<p>ग्राहक ने उस माइलस्टोन पर समस्या बताई है जिसे आपने पूरा होने का निशान लगाया था। हमारी टीम के जाँच करके फ़ैसला करने तक इसका भुगतान रोका गया है; हम आपसे संपर्क करेंगे।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನೀವು ಮುಗಿದಿದೆ ಎಂದು ಗುರುತಿಸಿದ ಒಂದು ಹಂತದ ಬಗ್ಗೆ ಗ್ರಾಹಕರು ಸಮಸ್ಯೆಯನ್ನು ತಿಳಿಸಿದ್ದಾರೆ. ನಮ್ಮ ತಂಡ ಪರಿಶೀಲಿಸಿ ನಿರ್ಧರಿಸುವವರೆಗೆ ಅದರ ಪಾವತಿಯನ್ನು ತಡೆಹಿಡಿಯಲಾಗಿದೆ; ನಾವು ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸುತ್ತೇವೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಒಂದು ಹಂತದ ಮೇಲೆ ಸಮಸ್ಯೆ',
          body: '<p>ನೀವು ಮುಗಿದಿದೆ ಎಂದು ಗುರುತಿಸಿದ ಒಂದು ಹಂತದ ಬಗ್ಗೆ ಗ್ರಾಹಕರು ಸಮಸ್ಯೆಯನ್ನು ತಿಳಿಸಿದ್ದಾರೆ. ನಮ್ಮ ತಂಡ ಪರಿಶೀಲಿಸಿ ನಿರ್ಧರಿಸುವವರೆಗೆ ಅದರ ಪಾವತಿಯನ್ನು ತಡೆಹಿಡಿಯಲಾಗಿದೆ; ನಾವು ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸುತ್ತೇವೆ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.issue_resolved': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{#if fullRelease}}हमारी टीम ने आपकी बताई समस्या की जाँच की है और माइलस्टोन का भुगतान आपके ठेकेदार को जारी कर दिया है।{{else}}{{#if fullRefund}}हमारी टीम ने आपकी बताई समस्या की जाँच की है: माइलस्टोन का भुगतान आपको वापस किया जाएगा।{{else}}हमारी टीम ने आपकी बताई समस्या की जाँच की है: माइलस्टोन के भुगतान का एक हिस्सा आपको वापस किया जाएगा और बाकी आपके ठेकेदार को दिया जाएगा।{{/if}}{{/if}}',
        },
        email: {
          subject: '{{brand.name}}: आपकी समस्या पर फ़ैसला हो गया है',
          body: '<p>{{#if fullRelease}}हमारी टीम ने आपकी बताई समस्या की जाँच की है और माइलस्टोन का भुगतान आपके ठेकेदार को जारी कर दिया है।{{else}}{{#if fullRefund}}हमारी टीम ने आपकी बताई समस्या की जाँच की है: माइलस्टोन का भुगतान आपको वापस किया जाएगा।{{else}}हमारी टीम ने आपकी बताई समस्या की जाँच की है: माइलस्टोन के भुगतान का एक हिस्सा आपको वापस किया जाएगा और बाकी आपके ठेकेदार को दिया जाएगा।{{/if}}{{/if}}</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{#if fullRelease}}ನೀವು ತಿಳಿಸಿದ ಸಮಸ್ಯೆಯನ್ನು ನಮ್ಮ ತಂಡ ಪರಿಶೀಲಿಸಿದೆ ಮತ್ತು ಹಂತದ ಪಾವತಿಯನ್ನು ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಬಿಡುಗಡೆ ಮಾಡಿದೆ.{{else}}{{#if fullRefund}}ನೀವು ತಿಳಿಸಿದ ಸಮಸ್ಯೆಯನ್ನು ನಮ್ಮ ತಂಡ ಪರಿಶೀಲಿಸಿದೆ: ಹಂತದ ಪಾವತಿಯನ್ನು ನಿಮಗೆ ಮರುಪಾವತಿ ಮಾಡಲಾಗುತ್ತದೆ.{{else}}ನೀವು ತಿಳಿಸಿದ ಸಮಸ್ಯೆಯನ್ನು ನಮ್ಮ ತಂಡ ಪರಿಶೀಲಿಸಿದೆ: ಹಂತದ ಪಾವತಿಯ ಒಂದು ಭಾಗವನ್ನು ನಿಮಗೆ ಮರುಪಾವತಿ ಮಾಡಲಾಗುತ್ತದೆ ಮತ್ತು ಉಳಿದದ್ದನ್ನು ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಪಾವತಿಸಲಾಗುತ್ತದೆ.{{/if}}{{/if}}',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಸಮಸ್ಯೆಯ ಬಗ್ಗೆ ನಿರ್ಧಾರವಾಗಿದೆ',
          body: '<p>{{#if fullRelease}}ನೀವು ತಿಳಿಸಿದ ಸಮಸ್ಯೆಯನ್ನು ನಮ್ಮ ತಂಡ ಪರಿಶೀಲಿಸಿದೆ ಮತ್ತು ಹಂತದ ಪಾವತಿಯನ್ನು ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಬಿಡುಗಡೆ ಮಾಡಿದೆ.{{else}}{{#if fullRefund}}ನೀವು ತಿಳಿಸಿದ ಸಮಸ್ಯೆಯನ್ನು ನಮ್ಮ ತಂಡ ಪರಿಶೀಲಿಸಿದೆ: ಹಂತದ ಪಾವತಿಯನ್ನು ನಿಮಗೆ ಮರುಪಾವತಿ ಮಾಡಲಾಗುತ್ತದೆ.{{else}}ನೀವು ತಿಳಿಸಿದ ಸಮಸ್ಯೆಯನ್ನು ನಮ್ಮ ತಂಡ ಪರಿಶೀಲಿಸಿದೆ: ಹಂತದ ಪಾವತಿಯ ಒಂದು ಭಾಗವನ್ನು ನಿಮಗೆ ಮರುಪಾವತಿ ಮಾಡಲಾಗುತ್ತದೆ ಮತ್ತು ಉಳಿದದ್ದನ್ನು ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಪಾವತಿಸಲಾಗುತ್ತದೆ.{{/if}}{{/if}}</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.issue_resolved_vendor': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{#if fullRelease}}ग्राहक ने एक माइलस्टोन पर जो समस्या बताई थी, उस पर फ़ैसला हो गया है: इसका भुगतान आपको जारी किया जा रहा है।{{else}}{{#if fullRefund}}ग्राहक ने एक माइलस्टोन पर जो समस्या बताई थी, उस पर फ़ैसला हो गया है: इसका भुगतान ग्राहक को वापस किया जाएगा।{{else}}ग्राहक ने एक माइलस्टोन पर जो समस्या बताई थी, उस पर फ़ैसला हो गया है: इसके भुगतान का एक हिस्सा ग्राहक को वापस किया जाएगा और बाकी आपको दिया जाएगा।{{/if}}{{/if}}',
        },
        email: {
          subject: '{{brand.name}}: एक समस्या पर फ़ैसला हो गया है',
          body: '<p>{{#if fullRelease}}ग्राहक ने एक माइलस्टोन पर जो समस्या बताई थी, उस पर फ़ैसला हो गया है: इसका भुगतान आपको जारी किया जा रहा है।{{else}}{{#if fullRefund}}ग्राहक ने एक माइलस्टोन पर जो समस्या बताई थी, उस पर फ़ैसला हो गया है: इसका भुगतान ग्राहक को वापस किया जाएगा।{{else}}ग्राहक ने एक माइलस्टोन पर जो समस्या बताई थी, उस पर फ़ैसला हो गया है: इसके भुगतान का एक हिस्सा ग्राहक को वापस किया जाएगा और बाकी आपको दिया जाएगा।{{/if}}{{/if}}</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{#if fullRelease}}ಗ್ರಾಹಕರು ಒಂದು ಹಂತದ ಬಗ್ಗೆ ತಿಳಿಸಿದ ಸಮಸ್ಯೆಯ ಬಗ್ಗೆ ನಿರ್ಧಾರವಾಗಿದೆ: ಅದರ ಪಾವತಿಯನ್ನು ನಿಮಗೆ ಬಿಡುಗಡೆ ಮಾಡಲಾಗುತ್ತಿದೆ.{{else}}{{#if fullRefund}}ಗ್ರಾಹಕರು ಒಂದು ಹಂತದ ಬಗ್ಗೆ ತಿಳಿಸಿದ ಸಮಸ್ಯೆಯ ಬಗ್ಗೆ ನಿರ್ಧಾರವಾಗಿದೆ: ಅದರ ಪಾವತಿಯನ್ನು ಗ್ರಾಹಕರಿಗೆ ಮರುಪಾವತಿ ಮಾಡಲಾಗುತ್ತದೆ.{{else}}ಗ್ರಾಹಕರು ಒಂದು ಹಂತದ ಬಗ್ಗೆ ತಿಳಿಸಿದ ಸಮಸ್ಯೆಯ ಬಗ್ಗೆ ನಿರ್ಧಾರವಾಗಿದೆ: ಅದರ ಪಾವತಿಯ ಒಂದು ಭಾಗವನ್ನು ಗ್ರಾಹಕರಿಗೆ ಮರುಪಾವತಿ ಮಾಡಲಾಗುತ್ತದೆ ಮತ್ತು ಉಳಿದದ್ದನ್ನು ನಿಮಗೆ ಪಾವತಿಸಲಾಗುತ್ತದೆ.{{/if}}{{/if}}',
        },
        email: {
          subject: '{{brand.name}}: ಒಂದು ಸಮಸ್ಯೆಯ ಬಗ್ಗೆ ನಿರ್ಧಾರವಾಗಿದೆ',
          body: '<p>{{#if fullRelease}}ಗ್ರಾಹಕರು ಒಂದು ಹಂತದ ಬಗ್ಗೆ ತಿಳಿಸಿದ ಸಮಸ್ಯೆಯ ಬಗ್ಗೆ ನಿರ್ಧಾರವಾಗಿದೆ: ಅದರ ಪಾವತಿಯನ್ನು ನಿಮಗೆ ಬಿಡುಗಡೆ ಮಾಡಲಾಗುತ್ತಿದೆ.{{else}}{{#if fullRefund}}ಗ್ರಾಹಕರು ಒಂದು ಹಂತದ ಬಗ್ಗೆ ತಿಳಿಸಿದ ಸಮಸ್ಯೆಯ ಬಗ್ಗೆ ನಿರ್ಧಾರವಾಗಿದೆ: ಅದರ ಪಾವತಿಯನ್ನು ಗ್ರಾಹಕರಿಗೆ ಮರುಪಾವತಿ ಮಾಡಲಾಗುತ್ತದೆ.{{else}}ಗ್ರಾಹಕರು ಒಂದು ಹಂತದ ಬಗ್ಗೆ ತಿಳಿಸಿದ ಸಮಸ್ಯೆಯ ಬಗ್ಗೆ ನಿರ್ಧಾರವಾಗಿದೆ: ಅದರ ಪಾವತಿಯ ಒಂದು ಭಾಗವನ್ನು ಗ್ರಾಹಕರಿಗೆ ಮರುಪಾವತಿ ಮಾಡಲಾಗುತ್ತದೆ ಮತ್ತು ಉಳಿದದ್ದನ್ನು ನಿಮಗೆ ಪಾವತಿಸಲಾಗುತ್ತದೆ.{{/if}}{{/if}}</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },

  // The money steps (TP-10): the contract signed, to both parties, and a milestone funded, to
  // the vendor (the customer's receipt is `hold.held`).
  'project.contract_signed': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपने और आपके ठेकेदार ने अनुबंध पर हस्ताक्षर कर दिए हैं। जब आप तैयार हों, अगले माइलस्टोन का भुगतान करें: पैसा सुरक्षित रखा जाता है और आपके काम को मंज़ूरी देने पर ही आपके ठेकेदार को जारी होता है।',
        },
        email: {
          subject: '{{brand.name}}: आपके अनुबंध पर हस्ताक्षर हो गए हैं',
          body: '<p>आपने और आपके ठेकेदार ने अनुबंध पर हस्ताक्षर कर दिए हैं। जब आप तैयार हों, अगले माइलस्टोन का भुगतान करें: पैसा सुरक्षित रखा जाता है और आपके काम को मंज़ूरी देने पर ही आपके ठेकेदार को जारी होता है।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನೀವು ಮತ್ತು ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ಇಬ್ಬರೂ ಒಪ್ಪಂದಕ್ಕೆ ಸಹಿ ಮಾಡಿದ್ದೀರಿ. ನೀವು ಸಿದ್ಧರಾದಾಗ ಮುಂದಿನ ಹಂತಕ್ಕೆ ಪಾವತಿಸಿ: ಹಣವನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ಇಡಲಾಗುತ್ತದೆ ಮತ್ತು ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಬಿಡುಗಡೆಯಾಗುತ್ತದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಒಪ್ಪಂದಕ್ಕೆ ಸಹಿ ಆಗಿದೆ',
          body: '<p>ನೀವು ಮತ್ತು ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರು ಇಬ್ಬರೂ ಒಪ್ಪಂದಕ್ಕೆ ಸಹಿ ಮಾಡಿದ್ದೀರಿ. ನೀವು ಸಿದ್ಧರಾದಾಗ ಮುಂದಿನ ಹಂತಕ್ಕೆ ಪಾವತಿಸಿ: ಹಣವನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ಇಡಲಾಗುತ್ತದೆ ಮತ್ತು ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ ನಿಮ್ಮ ಗುತ್ತಿಗೆದಾರರಿಗೆ ಬಿಡುಗಡೆಯಾಗುತ್ತದೆ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.contract_signed_vendor': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपने और ग्राहक ने अनुबंध पर हस्ताक्षर कर दिए हैं। ग्राहक जैसे ही किसी माइलस्टोन का भुगतान करेंगे, आपको बताया जाएगा; पैसे जमा होने के बाद ही उसका काम शुरू करें।',
        },
        email: {
          subject: '{{brand.name}}: अनुबंध पर हस्ताक्षर हो गए हैं',
          body: '<p>आपने और ग्राहक ने अनुबंध पर हस्ताक्षर कर दिए हैं। ग्राहक जैसे ही किसी माइलस्टोन का भुगतान करेंगे, आपको बताया जाएगा; पैसे जमा होने के बाद ही उसका काम शुरू करें।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನೀವು ಮತ್ತು ಗ್ರಾಹಕರು ಇಬ್ಬರೂ ಒಪ್ಪಂದಕ್ಕೆ ಸಹಿ ಮಾಡಿದ್ದೀರಿ. ಗ್ರಾಹಕರು ಒಂದು ಹಂತಕ್ಕೆ ಪಾವತಿಸಿದ ತಕ್ಷಣ ನಿಮಗೆ ತಿಳಿಸಲಾಗುತ್ತದೆ; ಹಣ ಜಮಾ ಆದ ನಂತರವೇ ಅದರ ಕೆಲಸವನ್ನು ಪ್ರಾರಂಭಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಒಪ್ಪಂದಕ್ಕೆ ಸಹಿ ಆಗಿದೆ',
          body: '<p>ನೀವು ಮತ್ತು ಗ್ರಾಹಕರು ಇಬ್ಬರೂ ಒಪ್ಪಂದಕ್ಕೆ ಸಹಿ ಮಾಡಿದ್ದೀರಿ. ಗ್ರಾಹಕರು ಒಂದು ಹಂತಕ್ಕೆ ಪಾವತಿಸಿದ ತಕ್ಷಣ ನಿಮಗೆ ತಿಳಿಸಲಾಗುತ್ತದೆ; ಹಣ ಜಮಾ ಆದ ನಂತರವೇ ಅದರ ಕೆಲಸವನ್ನು ಪ್ರಾರಂಭಿಸಿ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.milestone_funded': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'माइलस्टोन {{position}}{{#if title}} ({{title}}){{/if}} के लिए पैसे जमा हो गए हैं: ग्राहक का भुगतान सुरक्षित रखा गया है। आप काम शुरू कर सकते हैं; काम पूरा होने पर फ़ोटो के साथ उसे पूरा चिह्नित करें।',
        },
        email: {
          subject: '{{brand.name}}: एक माइलस्टोन के लिए पैसे जमा हो गए हैं',
          body: '<p>माइलस्टोन {{position}}{{#if title}} ({{title}}){{/if}} के लिए पैसे जमा हो गए हैं: ग्राहक का भुगतान सुरक्षित रखा गया है। आप काम शुरू कर सकते हैं; काम पूरा होने पर फ़ोटो के साथ उसे पूरा चिह्नित करें।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಹಂತ {{position}}{{#if title}} ({{title}}){{/if}} ಕ್ಕೆ ಹಣ ಜಮಾ ಆಗಿದೆ: ಗ್ರಾಹಕರ ಪಾವತಿಯನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ಇಡಲಾಗಿದೆ. ನೀವು ಕೆಲಸ ಪ್ರಾರಂಭಿಸಬಹುದು; ಕೆಲಸ ಮುಗಿದಾಗ ಫೋಟೋಗಳೊಂದಿಗೆ ಅದನ್ನು ಪೂರ್ಣಗೊಂಡಿದೆ ಎಂದು ಗುರುತಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಒಂದು ಹಂತಕ್ಕೆ ಹಣ ಜಮಾ ಆಗಿದೆ',
          body: '<p>ಹಂತ {{position}}{{#if title}} ({{title}}){{/if}} ಕ್ಕೆ ಹಣ ಜಮಾ ಆಗಿದೆ: ಗ್ರಾಹಕರ ಪಾವತಿಯನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ಇಡಲಾಗಿದೆ. ನೀವು ಕೆಲಸ ಪ್ರಾರಂಭಿಸಬಹುದು; ಕೆಲಸ ಮುಗಿದಾಗ ಫೋಟೋಗಳೊಂದಿಗೆ ಅದನ್ನು ಪೂರ್ಣಗೊಂಡಿದೆ ಎಂದು ಗುರುತಿಸಿ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },

  // A request and its quotes (TP-19): the customer's own request acknowledged, a revised quote,
  // and a vendor's quote not chosen (never the winner or a price).
  'project.requested': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'आपके अनुरोध के लिए धन्यवाद। {{#if packagePath}}हम आपके पैकेज के लिए सत्यापित प्रोफ़ेशनल की पुष्टि कर रहे हैं, और काम करने वाले को आप चुनेंगे।{{else}}हम साइट निरीक्षण तय करने के लिए आपको कॉल करेंगे; उसके बाद सत्यापित प्रोफ़ेशनल आपको कोटेशन भेजेंगे, जिनकी आप आमने-सामने तुलना कर सकेंगे।{{/if}} हम आमतौर पर कामकाजी घंटों में {{settings.crm.leads.first_response_minutes}} मिनट के भीतर कॉल करते हैं।',
        },
        email: {
          subject: '{{brand.name}}: हमें आपका अनुरोध मिल गया है',
          body: '<p>आपके अनुरोध के लिए धन्यवाद। {{#if packagePath}}हम आपके पैकेज के लिए सत्यापित प्रोफ़ेशनल की पुष्टि कर रहे हैं, और काम करने वाले को आप चुनेंगे।{{else}}हम साइट निरीक्षण तय करने के लिए आपको कॉल करेंगे; उसके बाद सत्यापित प्रोफ़ेशनल आपको कोटेशन भेजेंगे, जिनकी आप आमने-सामने तुलना कर सकेंगे।{{/if}} हम आमतौर पर कामकाजी घंटों में {{settings.crm.leads.first_response_minutes}} मिनट के भीतर कॉल करते हैं।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ ವಿನಂತಿಗೆ ಧನ್ಯವಾದಗಳು. {{#if packagePath}}ನಿಮ್ಮ ಪ್ಯಾಕೇಜ್‌ಗಾಗಿ ಪರಿಶೀಲಿತ ವೃತ್ತಿಪರರನ್ನು ನಾವು ಖಚಿತಪಡಿಸುತ್ತಿದ್ದೇವೆ, ಮತ್ತು ಕೆಲಸ ಮಾಡುವವರನ್ನು ನೀವೇ ಆಯ್ಕೆ ಮಾಡುತ್ತೀರಿ.{{else}}ಸೈಟ್ ತಪಾಸಣೆಯನ್ನು ನಿಗದಿಪಡಿಸಲು ನಾವು ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತೇವೆ; ಅದರ ನಂತರ ಪರಿಶೀಲಿತ ವೃತ್ತಿಪರರು ನಿಮಗೆ ಕೊಟೇಶನ್‌ಗಳನ್ನು ಕಳುಹಿಸುತ್ತಾರೆ, ಅವುಗಳನ್ನು ನೀವು ಅಕ್ಕಪಕ್ಕದಲ್ಲಿ ಹೋಲಿಸಬಹುದು.{{/if}} ನಾವು ಸಾಮಾನ್ಯವಾಗಿ ಕೆಲಸದ ಸಮಯದಲ್ಲಿ {{settings.crm.leads.first_response_minutes}} ನಿಮಿಷಗಳೊಳಗೆ ಕರೆ ಮಾಡುತ್ತೇವೆ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ವಿನಂತಿ ನಮಗೆ ತಲುಪಿದೆ',
          body: '<p>ನಿಮ್ಮ ವಿನಂತಿಗೆ ಧನ್ಯವಾದಗಳು. {{#if packagePath}}ನಿಮ್ಮ ಪ್ಯಾಕೇಜ್‌ಗಾಗಿ ಪರಿಶೀಲಿತ ವೃತ್ತಿಪರರನ್ನು ನಾವು ಖಚಿತಪಡಿಸುತ್ತಿದ್ದೇವೆ, ಮತ್ತು ಕೆಲಸ ಮಾಡುವವರನ್ನು ನೀವೇ ಆಯ್ಕೆ ಮಾಡುತ್ತೀರಿ.{{else}}ಸೈಟ್ ತಪಾಸಣೆಯನ್ನು ನಿಗದಿಪಡಿಸಲು ನಾವು ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತೇವೆ; ಅದರ ನಂತರ ಪರಿಶೀಲಿತ ವೃತ್ತಿಪರರು ನಿಮಗೆ ಕೊಟೇಶನ್‌ಗಳನ್ನು ಕಳುಹಿಸುತ್ತಾರೆ, ಅವುಗಳನ್ನು ನೀವು ಅಕ್ಕಪಕ್ಕದಲ್ಲಿ ಹೋಲಿಸಬಹುದು.{{/if}} ನಾವು ಸಾಮಾನ್ಯವಾಗಿ ಕೆಲಸದ ಸಮಯದಲ್ಲಿ {{settings.crm.leads.first_response_minutes}} ನಿಮಿಷಗಳೊಳಗೆ ಕರೆ ಮಾಡುತ್ತೇವೆ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.quote_revised': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'एक ठेकेदार ने आपके प्रोजेक्ट के लिए अपना कोटेशन संशोधित किया है। नया संस्करण आपके पास के कोटेशन की जगह लेता है; इसकी दूसरों से आमने-सामने तुलना करें।',
        },
        email: {
          subject: '{{brand.name}}: आपके प्रोजेक्ट के लिए संशोधित कोटेशन',
          body: '<p>एक ठेकेदार ने आपके प्रोजेक्ट के लिए अपना कोटेशन संशोधित किया है। नया संस्करण आपके पास के कोटेशन की जगह लेता है; इसकी दूसरों से आमने-सामने तुलना करें।</p><p><a href="{{link}}">कोटेशन की तुलना करें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಗುತ್ತಿಗೆದಾರರೊಬ್ಬರು ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗಾಗಿ ತಮ್ಮ ಕೊಟೇಶನ್ ಅನ್ನು ಪರಿಷ್ಕರಿಸಿದ್ದಾರೆ. ಹೊಸ ಆವೃತ್ತಿಯು ನಿಮ್ಮ ಬಳಿ ಇದ್ದ ಕೊಟೇಶನ್‌ನ ಬದಲಿಗೆ ಬರುತ್ತದೆ; ಅದನ್ನು ಇತರ ಕೊಟೇಶನ್‌ಗಳೊಂದಿಗೆ ಅಕ್ಕಪಕ್ಕದಲ್ಲಿ ಹೋಲಿಸಿ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಪರಿಷ್ಕೃತ ಕೊಟೇಶನ್',
          body: '<p>ಗುತ್ತಿಗೆದಾರರೊಬ್ಬರು ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್‌ಗಾಗಿ ತಮ್ಮ ಕೊಟೇಶನ್ ಅನ್ನು ಪರಿಷ್ಕರಿಸಿದ್ದಾರೆ. ಹೊಸ ಆವೃತ್ತಿಯು ನಿಮ್ಮ ಬಳಿ ಇದ್ದ ಕೊಟೇಶನ್‌ನ ಬದಲಿಗೆ ಬರುತ್ತದೆ; ಅದನ್ನು ಇತರ ಕೊಟೇಶನ್‌ಗಳೊಂದಿಗೆ ಅಕ್ಕಪಕ್ಕದಲ್ಲಿ ಹೋಲಿಸಿ.</p><p><a href="{{link}}">ಕೊಟೇಶನ್‌ಗಳನ್ನು ಹೋಲಿಸಿ</a></p>',
        },
      },
    },
  },
  'project.quote_not_selected': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ग्राहक ने इस प्रोजेक्ट के लिए दूसरा कोटेशन चुना है, इसलिए आपका कोटेशन नहीं चुना गया। कोटेशन भेजने के लिए धन्यवाद; इस पर आपको अब कुछ करने की ज़रूरत नहीं है।',
        },
        email: {
          subject: '{{brand.name}}: आपका कोटेशन नहीं चुना गया',
          body: '<p>ग्राहक ने इस प्रोजेक्ट के लिए दूसरा कोटेशन चुना है, इसलिए आपका कोटेशन नहीं चुना गया। कोटेशन भेजने के लिए धन्यवाद; इस पर आपको अब कुछ करने की ज़रूरत नहीं है।</p><p><a href="{{link}}">{{brand.name}} Pro खोलें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಗ್ರಾಹಕರು ಈ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಬೇರೆ ಕೊಟೇಶನ್ ಅನ್ನು ಆಯ್ಕೆ ಮಾಡಿದ್ದಾರೆ, ಆದ್ದರಿಂದ ನಿಮ್ಮ ಕೊಟೇಶನ್ ಆಯ್ಕೆಯಾಗಿಲ್ಲ. ಕೊಟೇಶನ್ ಕಳುಹಿಸಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು; ಇದರ ಬಗ್ಗೆ ನೀವು ಇನ್ನೇನೂ ಮಾಡಬೇಕಿಲ್ಲ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಕೊಟೇಶನ್ ಆಯ್ಕೆಯಾಗಿಲ್ಲ',
          body: '<p>ಗ್ರಾಹಕರು ಈ ಪ್ರಾಜೆಕ್ಟ್‌ಗೆ ಬೇರೆ ಕೊಟೇಶನ್ ಅನ್ನು ಆಯ್ಕೆ ಮಾಡಿದ್ದಾರೆ, ಆದ್ದರಿಂದ ನಿಮ್ಮ ಕೊಟೇಶನ್ ಆಯ್ಕೆಯಾಗಿಲ್ಲ. ಕೊಟೇಶನ್ ಕಳುಹಿಸಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು; ಇದರ ಬಗ್ಗೆ ನೀವು ಇನ್ನೇನೂ ಮಾಡಬೇಕಿಲ್ಲ.</p><p><a href="{{link}}">{{brand.name}} Pro ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },

  // Bookings, to the customer and the vendor (scheduling.md §5). The booking label is English
  // (Comms), so Hindi names it in brackets rather than give it a gender.
  'booking.confirmed': {
    hi: {
      category: 'transactional',
      channels: {
        sms: {
          body: 'आपकी बुकिंग ({{bookingLabel}}) {{datetime startsAt}} के लिए हो गई है। विवरण: {{link}}',
        },
        whatsapp: {
          body: 'आपकी बुकिंग ({{bookingLabel}}) {{datetime startsAt}} के लिए हो गई है। विवरण: {{link}}',
        },
        push: {
          title: '{{brand.name}}',
          body: 'आपकी बुकिंग ({{bookingLabel}}) {{datetime startsAt}} के लिए हो गई है।',
        },
        email: {
          subject: '{{brand.name}}: बुकिंग की पुष्टि हो गई',
          body: '<p>आपकी बुकिंग ({{bookingLabel}}) {{datetime startsAt}} के लिए हो गई है।{{#if joinUrl}} वीडियो कॉल में जुड़ें: {{joinUrl}}{{/if}}</p><p><a href="{{link}}">अपनी बुकिंग देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        sms: {
          body: 'ನಿಮ್ಮ {{bookingLabel}} {{datetime startsAt}} ಕ್ಕೆ ಬುಕ್ ಆಗಿದೆ. ವಿವರಗಳು: {{link}}',
        },
        whatsapp: {
          body: 'ನಿಮ್ಮ {{bookingLabel}} {{datetime startsAt}} ಕ್ಕೆ ಬುಕ್ ಆಗಿದೆ. ವಿವರಗಳು: {{link}}',
        },
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ {{bookingLabel}} {{datetime startsAt}} ಕ್ಕೆ ಬುಕ್ ಆಗಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಬುಕಿಂಗ್ ದೃಢಪಟ್ಟಿದೆ',
          body: '<p>ನಿಮ್ಮ {{bookingLabel}} {{datetime startsAt}} ಕ್ಕೆ ಬುಕ್ ಆಗಿದೆ.{{#if joinUrl}} ವೀಡಿಯೊ ಕರೆಗೆ ಸೇರಿ: {{joinUrl}}{{/if}}</p><p><a href="{{link}}">ನಿಮ್ಮ ಬುಕಿಂಗ್ ನೋಡಿ</a></p>',
        },
      },
    },
  },
  'booking.assigned': {
    hi: {
      category: 'transactional',
      channels: {
        sms: {
          body: '{{datetime startsAt}} के लिए आपके साथ एक बुकिंग ({{bookingLabel}}) हुई है। इसे अपने कैलेंडर में देखें। विवरण: {{link}}',
        },
        whatsapp: {
          body: '{{datetime startsAt}} के लिए आपके साथ एक बुकिंग ({{bookingLabel}}) हुई है। इसे अपने कैलेंडर में देखें। विवरण: {{link}}',
        },
        push: {
          title: '{{brand.name}}',
          body: '{{datetime startsAt}} के लिए आपके साथ एक बुकिंग ({{bookingLabel}}) हुई है। इसे अपने कैलेंडर में देखें।',
        },
        email: {
          subject: '{{brand.name}}: नई बुकिंग',
          body: '<p>{{datetime startsAt}} के लिए आपके साथ एक बुकिंग ({{bookingLabel}}) हुई है। इसे अपने कैलेंडर में देखें।</p><p><a href="{{link}}">अपनी बुकिंग देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        sms: {
          body: '{{datetime startsAt}} ಕ್ಕೆ ನಿಮ್ಮೊಂದಿಗೆ ಒಂದು {{bookingLabel}} ಬುಕ್ ಆಗಿದೆ. ಅದನ್ನು ನಿಮ್ಮ ಕ್ಯಾಲೆಂಡರ್‌ನಲ್ಲಿ ನೋಡಿ. ವಿವರಗಳು: {{link}}',
        },
        whatsapp: {
          body: '{{datetime startsAt}} ಕ್ಕೆ ನಿಮ್ಮೊಂದಿಗೆ ಒಂದು {{bookingLabel}} ಬುಕ್ ಆಗಿದೆ. ಅದನ್ನು ನಿಮ್ಮ ಕ್ಯಾಲೆಂಡರ್‌ನಲ್ಲಿ ನೋಡಿ. ವಿವರಗಳು: {{link}}',
        },
        push: {
          title: '{{brand.name}}',
          body: '{{datetime startsAt}} ಕ್ಕೆ ನಿಮ್ಮೊಂದಿಗೆ ಒಂದು {{bookingLabel}} ಬುಕ್ ಆಗಿದೆ. ಅದನ್ನು ನಿಮ್ಮ ಕ್ಯಾಲೆಂಡರ್‌ನಲ್ಲಿ ನೋಡಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಹೊಸ ಬುಕಿಂಗ್',
          body: '<p>{{datetime startsAt}} ಕ್ಕೆ ನಿಮ್ಮೊಂದಿಗೆ ಒಂದು {{bookingLabel}} ಬುಕ್ ಆಗಿದೆ. ಅದನ್ನು ನಿಮ್ಮ ಕ್ಯಾಲೆಂಡರ್‌ನಲ್ಲಿ ನೋಡಿ.</p><p><a href="{{link}}">ನಿಮ್ಮ ಬುಕಿಂಗ್ ನೋಡಿ</a></p>',
        },
      },
    },
  },
  'booking.rescheduled': {
    hi: {
      category: 'transactional',
      channels: {
        sms: {
          body: 'आपकी बुकिंग ({{bookingLabel}}) अब {{datetime startsAt}} पर है। विवरण: {{link}}',
        },
        whatsapp: {
          body: 'आपकी बुकिंग ({{bookingLabel}}) अब {{datetime startsAt}} पर है। विवरण: {{link}}',
        },
        push: {
          title: '{{brand.name}}',
          body: 'आपकी बुकिंग ({{bookingLabel}}) अब {{datetime startsAt}} पर है।',
        },
        email: {
          subject: '{{brand.name}}: बुकिंग का समय बदला',
          body: '<p>आपकी बुकिंग ({{bookingLabel}}) अब {{datetime startsAt}} पर है।{{#if joinUrl}} वीडियो कॉल में जुड़ें: {{joinUrl}}{{/if}}</p><p><a href="{{link}}">अपनी बुकिंग देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        sms: {
          body: 'ನಿಮ್ಮ {{bookingLabel}} ಅನ್ನು {{datetime startsAt}} ಕ್ಕೆ ಬದಲಾಯಿಸಲಾಗಿದೆ. ವಿವರಗಳು: {{link}}',
        },
        whatsapp: {
          body: 'ನಿಮ್ಮ {{bookingLabel}} ಅನ್ನು {{datetime startsAt}} ಕ್ಕೆ ಬದಲಾಯಿಸಲಾಗಿದೆ. ವಿವರಗಳು: {{link}}',
        },
        push: {
          title: '{{brand.name}}',
          body: 'ನಿಮ್ಮ {{bookingLabel}} ಅನ್ನು {{datetime startsAt}} ಕ್ಕೆ ಬದಲಾಯಿಸಲಾಗಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಬುಕಿಂಗ್ ಸಮಯ ಬದಲಾಗಿದೆ',
          body: '<p>ನಿಮ್ಮ {{bookingLabel}} ಅನ್ನು {{datetime startsAt}} ಕ್ಕೆ ಬದಲಾಯಿಸಲಾಗಿದೆ.{{#if joinUrl}} ವೀಡಿಯೊ ಕರೆಗೆ ಸೇರಿ: {{joinUrl}}{{/if}}</p><p><a href="{{link}}">ನಿಮ್ಮ ಬುಕಿಂಗ್ ನೋಡಿ</a></p>',
        },
      },
    },
  },
  'booking.cancelled': {
    hi: {
      category: 'transactional',
      channels: {
        sms: {
          body: '{{datetime startsAt}} की आपकी बुकिंग ({{bookingLabel}}) रद्द कर दी गई है। विवरण: {{link}}',
        },
        whatsapp: {
          body: '{{datetime startsAt}} की आपकी बुकिंग ({{bookingLabel}}) रद्द कर दी गई है। विवरण: {{link}}',
        },
        push: {
          title: '{{brand.name}}',
          body: '{{datetime startsAt}} की आपकी बुकिंग ({{bookingLabel}}) रद्द कर दी गई है।',
        },
        email: {
          subject: '{{brand.name}}: बुकिंग रद्द हो गई',
          body: '<p>{{datetime startsAt}} की आपकी बुकिंग ({{bookingLabel}}) रद्द कर दी गई है।</p><p><a href="{{link}}">अपनी बुकिंग देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        sms: {
          body: '{{datetime startsAt}} ರ ನಿಮ್ಮ {{bookingLabel}} ರದ್ದಾಗಿದೆ. ವಿವರಗಳು: {{link}}',
        },
        whatsapp: {
          body: '{{datetime startsAt}} ರ ನಿಮ್ಮ {{bookingLabel}} ರದ್ದಾಗಿದೆ. ವಿವರಗಳು: {{link}}',
        },
        push: {
          title: '{{brand.name}}',
          body: '{{datetime startsAt}} ರ ನಿಮ್ಮ {{bookingLabel}} ರದ್ದಾಗಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಬುಕಿಂಗ್ ರದ್ದಾಗಿದೆ',
          body: '<p>{{datetime startsAt}} ರ ನಿಮ್ಮ {{bookingLabel}} ರದ್ದಾಗಿದೆ.</p><p><a href="{{link}}">ನಿಮ್ಮ ಬುಕಿಂಗ್ ನೋಡಿ</a></p>',
        },
      },
    },
  },
  'booking.reminder': {
    hi: {
      category: 'transactional',
      channels: {
        sms: {
          body: 'याद दिलाना: आपकी बुकिंग ({{bookingLabel}}) {{datetime startsAt}} पर है। विवरण: {{link}}',
        },
        whatsapp: {
          body: 'याद दिलाना: आपकी बुकिंग ({{bookingLabel}}) {{datetime startsAt}} पर है। विवरण: {{link}}',
        },
        push: {
          title: '{{brand.name}}',
          body: 'याद दिलाना: आपकी बुकिंग ({{bookingLabel}}) {{datetime startsAt}} पर है।',
        },
        email: {
          subject: '{{brand.name}}: बुकिंग रिमाइंडर',
          body: '<p>याद दिलाना: आपकी बुकिंग ({{bookingLabel}}) {{datetime startsAt}} पर है।{{#if joinUrl}} वीडियो कॉल में जुड़ें: {{joinUrl}}{{/if}}</p><p><a href="{{link}}">अपनी बुकिंग देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        sms: {
          body: 'ಜ್ಞಾಪನೆ: ನಿಮ್ಮ {{bookingLabel}} {{datetime startsAt}} ಕ್ಕೆ ಇದೆ. ವಿವರಗಳು: {{link}}',
        },
        whatsapp: {
          body: 'ಜ್ಞಾಪನೆ: ನಿಮ್ಮ {{bookingLabel}} {{datetime startsAt}} ಕ್ಕೆ ಇದೆ. ವಿವರಗಳು: {{link}}',
        },
        push: {
          title: '{{brand.name}}',
          body: 'ಜ್ಞಾಪನೆ: ನಿಮ್ಮ {{bookingLabel}} {{datetime startsAt}} ಕ್ಕೆ ಇದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಬುಕಿಂಗ್ ಜ್ಞಾಪನೆ',
          body: '<p>ಜ್ಞಾಪನೆ: ನಿಮ್ಮ {{bookingLabel}} {{datetime startsAt}} ಕ್ಕೆ ಇದೆ.{{#if joinUrl}} ವೀಡಿಯೊ ಕರೆಗೆ ಸೇರಿ: {{joinUrl}}{{/if}}</p><p><a href="{{link}}">ನಿಮ್ಮ ಬುಕಿಂಗ್ ನೋಡಿ</a></p>',
        },
      },
    },
  },

  // Sign-in and account codes (Identity's direct sends; i18n.md U10 and §9 Q4: Identity does
  // not pass a language yet, so these wait for it).
  'otp.login': {
    hi: {
      category: 'security',
      channels: {
        sms: {
          body: '{{code}} साइन इन करने के लिए आपका {{brand.name}} कोड है। यह 5 मिनट में समाप्त हो जाएगा। इसे किसी के साथ साझा न करें।',
        },
        whatsapp: {
          body: '{{code}} साइन इन करने के लिए आपका {{brand.name}} कोड है। यह 5 मिनट में समाप्त हो जाएगा। इसे किसी के साथ साझा न करें।',
        },
        email: {
          subject: 'साइन इन करने के लिए आपका {{brand.name}} कोड',
          body: '<p>साइन इन करने के लिए आपका कोड <strong>{{code}}</strong> है।</p><p>यह 5 मिनट में समाप्त हो जाएगा। अगर आपने इसे नहीं माँगा था, तो आप इस ईमेल को अनदेखा कर सकते हैं।</p>',
        },
      },
    },
    kn: {
      category: 'security',
      channels: {
        sms: {
          body: '{{code}} ಸೈನ್ ಇನ್ ಮಾಡಲು ನಿಮ್ಮ {{brand.name}} ಕೋಡ್ ಆಗಿದೆ. ಇದು 5 ನಿಮಿಷಗಳಲ್ಲಿ ಅವಧಿ ಮೀರುತ್ತದೆ. ಇದನ್ನು ಯಾರೊಂದಿಗೂ ಹಂಚಿಕೊಳ್ಳಬೇಡಿ.',
        },
        whatsapp: {
          body: '{{code}} ಸೈನ್ ಇನ್ ಮಾಡಲು ನಿಮ್ಮ {{brand.name}} ಕೋಡ್ ಆಗಿದೆ. ಇದು 5 ನಿಮಿಷಗಳಲ್ಲಿ ಅವಧಿ ಮೀರುತ್ತದೆ. ಇದನ್ನು ಯಾರೊಂದಿಗೂ ಹಂಚಿಕೊಳ್ಳಬೇಡಿ.',
        },
        email: {
          subject: 'ಸೈನ್ ಇನ್ ಮಾಡಲು ನಿಮ್ಮ {{brand.name}} ಕೋಡ್',
          body: '<p>ಸೈನ್ ಇನ್ ಮಾಡಲು ನಿಮ್ಮ ಕೋಡ್ <strong>{{code}}</strong>.</p><p>ಇದು 5 ನಿಮಿಷಗಳಲ್ಲಿ ಅವಧಿ ಮೀರುತ್ತದೆ. ನೀವು ಇದನ್ನು ಕೇಳದಿದ್ದರೆ, ಈ ಇಮೇಲ್ ಅನ್ನು ನಿರ್ಲಕ್ಷಿಸಬಹುದು.</p>',
        },
      },
    },
  },
  'otp.verify_identity': {
    hi: {
      category: 'security',
      channels: {
        sms: {
          body: '{{code}} इस संपर्क की पुष्टि के लिए आपका {{brand.name}} कोड है। यह 5 मिनट में समाप्त हो जाएगा। इसे किसी के साथ साझा न करें।',
        },
        whatsapp: {
          body: '{{code}} इस संपर्क की पुष्टि के लिए आपका {{brand.name}} कोड है। यह 5 मिनट में समाप्त हो जाएगा। इसे किसी के साथ साझा न करें।',
        },
        email: {
          subject: 'इस संपर्क की पुष्टि के लिए आपका {{brand.name}} कोड',
          body: '<p>इस संपर्क की पुष्टि के लिए आपका कोड <strong>{{code}}</strong> है।</p><p>यह 5 मिनट में समाप्त हो जाएगा। अगर आपने इसे नहीं माँगा था, तो आप इस ईमेल को अनदेखा कर सकते हैं।</p>',
        },
      },
    },
    kn: {
      category: 'security',
      channels: {
        sms: {
          body: '{{code}} ಈ ಸಂಪರ್ಕವನ್ನು ದೃಢೀಕರಿಸಲು ನಿಮ್ಮ {{brand.name}} ಕೋಡ್ ಆಗಿದೆ. ಇದು 5 ನಿಮಿಷಗಳಲ್ಲಿ ಅವಧಿ ಮೀರುತ್ತದೆ. ಇದನ್ನು ಯಾರೊಂದಿಗೂ ಹಂಚಿಕೊಳ್ಳಬೇಡಿ.',
        },
        whatsapp: {
          body: '{{code}} ಈ ಸಂಪರ್ಕವನ್ನು ದೃಢೀಕರಿಸಲು ನಿಮ್ಮ {{brand.name}} ಕೋಡ್ ಆಗಿದೆ. ಇದು 5 ನಿಮಿಷಗಳಲ್ಲಿ ಅವಧಿ ಮೀರುತ್ತದೆ. ಇದನ್ನು ಯಾರೊಂದಿಗೂ ಹಂಚಿಕೊಳ್ಳಬೇಡಿ.',
        },
        email: {
          subject: 'ಈ ಸಂಪರ್ಕವನ್ನು ದೃಢೀಕರಿಸಲು ನಿಮ್ಮ {{brand.name}} ಕೋಡ್',
          body: '<p>ಈ ಸಂಪರ್ಕವನ್ನು ದೃಢೀಕರಿಸಲು ನಿಮ್ಮ ಕೋಡ್ <strong>{{code}}</strong>.</p><p>ಇದು 5 ನಿಮಿಷಗಳಲ್ಲಿ ಅವಧಿ ಮೀರುತ್ತದೆ. ನೀವು ಇದನ್ನು ಕೇಳದಿದ್ದರೆ, ಈ ಇಮೇಲ್ ಅನ್ನು ನಿರ್ಲಕ್ಷಿಸಬಹುದು.</p>',
        },
      },
    },
  },
  'otp.step_up': {
    hi: {
      category: 'security',
      channels: {
        sms: {
          body: '{{code}} खाते में बदलाव की पुष्टि के लिए आपका {{brand.name}} कोड है। यह 5 मिनट में समाप्त हो जाएगा। इसे किसी के साथ साझा न करें।',
        },
        whatsapp: {
          body: '{{code}} खाते में बदलाव की पुष्टि के लिए आपका {{brand.name}} कोड है। यह 5 मिनट में समाप्त हो जाएगा। इसे किसी के साथ साझा न करें।',
        },
        email: {
          subject: 'खाते में बदलाव की पुष्टि के लिए आपका {{brand.name}} कोड',
          body: '<p>खाते में बदलाव की पुष्टि के लिए आपका कोड <strong>{{code}}</strong> है।</p><p>यह 5 मिनट में समाप्त हो जाएगा। अगर आपने इसे नहीं माँगा था, तो आप इस ईमेल को अनदेखा कर सकते हैं।</p>',
        },
      },
    },
    kn: {
      category: 'security',
      channels: {
        sms: {
          body: '{{code}} ಖಾತೆಯ ಬದಲಾವಣೆಯನ್ನು ದೃಢೀಕರಿಸಲು ನಿಮ್ಮ {{brand.name}} ಕೋಡ್ ಆಗಿದೆ. ಇದು 5 ನಿಮಿಷಗಳಲ್ಲಿ ಅವಧಿ ಮೀರುತ್ತದೆ. ಇದನ್ನು ಯಾರೊಂದಿಗೂ ಹಂಚಿಕೊಳ್ಳಬೇಡಿ.',
        },
        whatsapp: {
          body: '{{code}} ಖಾತೆಯ ಬದಲಾವಣೆಯನ್ನು ದೃಢೀಕರಿಸಲು ನಿಮ್ಮ {{brand.name}} ಕೋಡ್ ಆಗಿದೆ. ಇದು 5 ನಿಮಿಷಗಳಲ್ಲಿ ಅವಧಿ ಮೀರುತ್ತದೆ. ಇದನ್ನು ಯಾರೊಂದಿಗೂ ಹಂಚಿಕೊಳ್ಳಬೇಡಿ.',
        },
        email: {
          subject: 'ಖಾತೆಯ ಬದಲಾವಣೆಯನ್ನು ದೃಢೀಕರಿಸಲು ನಿಮ್ಮ {{brand.name}} ಕೋಡ್',
          body: '<p>ಖಾತೆಯ ಬದಲಾವಣೆಯನ್ನು ದೃಢೀಕರಿಸಲು ನಿಮ್ಮ ಕೋಡ್ <strong>{{code}}</strong>.</p><p>ಇದು 5 ನಿಮಿಷಗಳಲ್ಲಿ ಅವಧಿ ಮೀರುತ್ತದೆ. ನೀವು ಇದನ್ನು ಕೇಳದಿದ್ದರೆ, ಈ ಇಮೇಲ್ ಅನ್ನು ನಿರ್ಲಕ್ಷಿಸಬಹುದು.</p>',
        },
      },
    },
  },
  'org.invite': {
    hi: {
      category: 'transactional',
      channels: {
        sms: {
          body: 'आपको {{brand.name}} पर {{orgName}} में {{role}} के रूप में जुड़ने का आमंत्रण है। स्वीकार करने के लिए साइन इन करें: {{link}}',
        },
        whatsapp: {
          body: 'आपको {{brand.name}} पर {{orgName}} में {{role}} के रूप में जुड़ने का आमंत्रण है। स्वीकार करने के लिए साइन इन करें: {{link}}',
        },
        email: {
          subject: '{{brand.name}} पर {{orgName}} से जुड़ें',
          body: '<p>आपको <strong>{{orgName}}</strong> में {{role}} के रूप में जुड़ने का आमंत्रण है।</p><p>स्वीकार करने के लिए <a href="{{link}}">साइन इन करें</a>। यह आमंत्रण {{settings.identity.invites.ttl_days}} दिनों में समाप्त हो जाएगा।</p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        sms: {
          body: '{{brand.name}} ನಲ್ಲಿ {{orgName}} ಗೆ {{role}} ಆಗಿ ಸೇರಲು ನಿಮ್ಮನ್ನು ಆಹ್ವಾನಿಸಲಾಗಿದೆ. ಸ್ವೀಕರಿಸಲು ಸೈನ್ ಇನ್ ಮಾಡಿ: {{link}}',
        },
        whatsapp: {
          body: '{{brand.name}} ನಲ್ಲಿ {{orgName}} ಗೆ {{role}} ಆಗಿ ಸೇರಲು ನಿಮ್ಮನ್ನು ಆಹ್ವಾನಿಸಲಾಗಿದೆ. ಸ್ವೀಕರಿಸಲು ಸೈನ್ ಇನ್ ಮಾಡಿ: {{link}}',
        },
        email: {
          subject: '{{brand.name}} ನಲ್ಲಿ {{orgName}} ಗೆ ಸೇರಿ',
          body: '<p><strong>{{orgName}}</strong> ಗೆ {{role}} ಆಗಿ ಸೇರಲು ನಿಮ್ಮನ್ನು ಆಹ್ವಾನಿಸಲಾಗಿದೆ.</p><p>ಸ್ವೀಕರಿಸಲು <a href="{{link}}">ಸೈನ್ ಇನ್ ಮಾಡಿ</a>. ಈ ಆಹ್ವಾನ {{settings.identity.invites.ttl_days}} ದಿನಗಳಲ್ಲಿ ಅವಧಿ ಮೀರುತ್ತದೆ.</p>',
        },
      },
    },
  },
  'session.new_device': {
    hi: {
      category: 'security',
      channels: {
        sms: {
          body: '{{date at}} को आपके {{brand.name}} खाते में नया साइन-इन हुआ। यह आप नहीं थे? अपनी खाता सेटिंग में जाकर दूसरे डिवाइस से साइन आउट करें।',
        },
        email: {
          subject: 'आपके {{brand.name}} खाते में नया साइन-इन',
          body: '<p>{{date at}} को आपके खाते में साइन इन किया गया।</p><p>अगर यह आप नहीं थे, तो अपनी खाता सेटिंग से दूसरे डिवाइस से साइन आउट करें।</p>',
        },
      },
    },
    kn: {
      category: 'security',
      channels: {
        sms: {
          body: '{{date at}} ರಂದು ನಿಮ್ಮ {{brand.name}} ಖಾತೆಗೆ ಹೊಸ ಸೈನ್-ಇನ್ ಆಗಿದೆ. ಇದು ನೀವಲ್ಲವೇ? ನಿಮ್ಮ ಖಾತೆ ಸೆಟ್ಟಿಂಗ್‌ಗಳಲ್ಲಿ ಇತರ ಸಾಧನಗಳಿಂದ ಸೈನ್ ಔಟ್ ಮಾಡಿ.',
        },
        email: {
          subject: 'ನಿಮ್ಮ {{brand.name}} ಖಾತೆಗೆ ಹೊಸ ಸೈನ್-ಇನ್',
          body: '<p>{{date at}} ರಂದು ನಿಮ್ಮ ಖಾತೆಗೆ ಸೈನ್ ಇನ್ ಮಾಡಲಾಗಿದೆ.</p><p>ಇದು ನೀವಲ್ಲದಿದ್ದರೆ, ನಿಮ್ಮ ಖಾತೆ ಸೆಟ್ಟಿಂಗ್‌ಗಳಿಂದ ಇತರ ಸಾಧನಗಳಿಂದ ಸೈನ್ ಔಟ್ ಮಾಡಿ.</p>',
        },
      },
    },
  },

  // Money held, released and refunded, and payouts (payments). The purpose label is English
  // (Comms).
  'hold.held': {
    hi: {
      category: 'transactional',
      channels: {
        sms: {
          body: '{{purposeLabel}} के लिए {{money amount}} सुरक्षित रखे गए हैं। यह राशि तभी जारी होगी जब आप काम को मंज़ूरी देंगे।',
        },
        whatsapp: {
          body: '{{purposeLabel}} के लिए {{money amount}} सुरक्षित रखे गए हैं। यह राशि तभी जारी होगी जब आप काम को मंज़ूरी देंगे।',
        },
        push: {
          title: '{{brand.name}}',
          body: '{{purposeLabel}} के लिए {{money amount}} सुरक्षित रखे गए हैं। यह राशि तभी जारी होगी जब आप काम को मंज़ूरी देंगे।',
        },
        email: {
          subject: '{{brand.name}}: भुगतान सुरक्षित रखा गया',
          body: '<p>{{purposeLabel}} के लिए {{money amount}} सुरक्षित रखे गए हैं। यह राशि तभी जारी होगी जब आप काम को मंज़ूरी देंगे।</p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        sms: {
          body: '{{purposeLabel}} ಗಾಗಿ {{money amount}} ಅನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ಇಡಲಾಗಿದೆ. ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ ಅದು ಬಿಡುಗಡೆಯಾಗುತ್ತದೆ.',
        },
        whatsapp: {
          body: '{{purposeLabel}} ಗಾಗಿ {{money amount}} ಅನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ಇಡಲಾಗಿದೆ. ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ ಅದು ಬಿಡುಗಡೆಯಾಗುತ್ತದೆ.',
        },
        push: {
          title: '{{brand.name}}',
          body: '{{purposeLabel}} ಗಾಗಿ {{money amount}} ಅನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ಇಡಲಾಗಿದೆ. ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ ಅದು ಬಿಡುಗಡೆಯಾಗುತ್ತದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಪಾವತಿಯನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ಇಡಲಾಗಿದೆ',
          body: '<p>{{purposeLabel}} ಗಾಗಿ {{money amount}} ಅನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ಇಡಲಾಗಿದೆ. ನೀವು ಕೆಲಸವನ್ನು ಅನುಮೋದಿಸಿದಾಗ ಮಾತ್ರ ಅದು ಬಿಡುಗಡೆಯಾಗುತ್ತದೆ.</p>',
        },
      },
    },
  },
  'hold.released': {
    hi: {
      category: 'transactional',
      channels: {
        sms: {
          body: '{{purposeLabel}} के लिए {{money amount}} वेंडर को जारी कर दिए गए हैं।',
        },
        whatsapp: {
          body: '{{purposeLabel}} के लिए {{money amount}} वेंडर को जारी कर दिए गए हैं।',
        },
        push: {
          title: '{{brand.name}}',
          body: '{{purposeLabel}} के लिए {{money amount}} वेंडर को जारी कर दिए गए हैं।',
        },
        email: {
          subject: '{{brand.name}}: भुगतान जारी किया गया',
          body: '<p>{{purposeLabel}} के लिए {{money amount}} वेंडर को जारी कर दिए गए हैं।</p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        sms: {
          body: '{{purposeLabel}} ಗಾಗಿ {{money amount}} ಅನ್ನು ವೆಂಡರ್‌ಗೆ ಬಿಡುಗಡೆ ಮಾಡಲಾಗಿದೆ.',
        },
        whatsapp: {
          body: '{{purposeLabel}} ಗಾಗಿ {{money amount}} ಅನ್ನು ವೆಂಡರ್‌ಗೆ ಬಿಡುಗಡೆ ಮಾಡಲಾಗಿದೆ.',
        },
        push: {
          title: '{{brand.name}}',
          body: '{{purposeLabel}} ಗಾಗಿ {{money amount}} ಅನ್ನು ವೆಂಡರ್‌ಗೆ ಬಿಡುಗಡೆ ಮಾಡಲಾಗಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಪಾವತಿ ಬಿಡುಗಡೆಯಾಗಿದೆ',
          body: '<p>{{purposeLabel}} ಗಾಗಿ {{money amount}} ಅನ್ನು ವೆಂಡರ್‌ಗೆ ಬಿಡುಗಡೆ ಮಾಡಲಾಗಿದೆ.</p>',
        },
      },
    },
  },
  'hold.refunded': {
    hi: {
      category: 'transactional',
      channels: {
        sms: {
          body: '{{purposeLabel}} के लिए {{money amount}} आपके मूल भुगतान के तरीके में वापस किए जा रहे हैं।',
        },
        whatsapp: {
          body: '{{purposeLabel}} के लिए {{money amount}} आपके मूल भुगतान के तरीके में वापस किए जा रहे हैं।',
        },
        push: {
          title: '{{brand.name}}',
          body: '{{purposeLabel}} के लिए {{money amount}} आपके मूल भुगतान के तरीके में वापस किए जा रहे हैं।',
        },
        email: {
          subject: '{{brand.name}}: रिफ़ंड शुरू हो गया',
          body: '<p>{{purposeLabel}} के लिए {{money amount}} आपके मूल भुगतान के तरीके में वापस किए जा रहे हैं।</p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        sms: {
          body: '{{purposeLabel}} ಗಾಗಿ {{money amount}} ಅನ್ನು ನಿಮ್ಮ ಮೂಲ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಮರುಪಾವತಿಸಲಾಗುತ್ತಿದೆ.',
        },
        whatsapp: {
          body: '{{purposeLabel}} ಗಾಗಿ {{money amount}} ಅನ್ನು ನಿಮ್ಮ ಮೂಲ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಮರುಪಾವತಿಸಲಾಗುತ್ತಿದೆ.',
        },
        push: {
          title: '{{brand.name}}',
          body: '{{purposeLabel}} ಗಾಗಿ {{money amount}} ಅನ್ನು ನಿಮ್ಮ ಮೂಲ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಮರುಪಾವತಿಸಲಾಗುತ್ತಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಮರುಪಾವತಿ ಆರಂಭವಾಗಿದೆ',
          body: '<p>{{purposeLabel}} ಗಾಗಿ {{money amount}} ಅನ್ನು ನಿಮ್ಮ ಮೂಲ ಪಾವತಿ ವಿಧಾನಕ್ಕೆ ಮರುಪಾವತಿಸಲಾಗುತ್ತಿದೆ.</p>',
        },
      },
    },
  },
  'payout.settled': {
    hi: {
      category: 'transactional',
      channels: {
        sms: {
          body: '{{money amount}} आपके बैंक खाते में भेज दिए गए हैं।',
        },
        whatsapp: {
          body: '{{money amount}} आपके बैंक खाते में भेज दिए गए हैं।',
        },
        push: {
          title: '{{brand.name}}',
          body: '{{money amount}} आपके बैंक खाते में भेज दिए गए हैं।',
        },
        email: {
          subject: '{{brand.name}}: भुगतान भेज दिया गया',
          body: '<p>{{money amount}} आपके बैंक खाते में भेज दिए गए हैं।</p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        sms: {
          body: '{{money amount}} ಅನ್ನು ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆಗೆ ಪಾವತಿಸಲಾಗಿದೆ.',
        },
        whatsapp: {
          body: '{{money amount}} ಅನ್ನು ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆಗೆ ಪಾವತಿಸಲಾಗಿದೆ.',
        },
        push: {
          title: '{{brand.name}}',
          body: '{{money amount}} ಅನ್ನು ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆಗೆ ಪಾವತಿಸಲಾಗಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಪಾವತಿ ಕಳುಹಿಸಲಾಗಿದೆ',
          body: '<p>{{money amount}} ಅನ್ನು ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆಗೆ ಪಾವತಿಸಲಾಗಿದೆ.</p>',
        },
      },
    },
  },
  'payout.failed': {
    hi: {
      category: 'transactional',
      channels: {
        sms: {
          body: 'हम {{money amount}} आपके बैंक खाते में नहीं भेज सके। हमारी फ़ाइनेंस टीम इसकी जाँच कर रही है।',
        },
        whatsapp: {
          body: 'हम {{money amount}} आपके बैंक खाते में नहीं भेज सके। हमारी फ़ाइनेंस टीम इसकी जाँच कर रही है।',
        },
        push: {
          title: '{{brand.name}}',
          body: 'हम {{money amount}} आपके बैंक खाते में नहीं भेज सके। हमारी फ़ाइनेंस टीम इसकी जाँच कर रही है।',
        },
        email: {
          subject: '{{brand.name}}: भुगतान विफल रहा',
          body: '<p>हम {{money amount}} आपके बैंक खाते में नहीं भेज सके। हमारी फ़ाइनेंस टीम इसकी जाँच कर रही है।</p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        sms: {
          body: '{{money amount}} ಅನ್ನು ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆಗೆ ಪಾವತಿಸಲು ನಮಗೆ ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ನಮ್ಮ ಹಣಕಾಸು ತಂಡ ಇದನ್ನು ಪರಿಶೀಲಿಸುತ್ತಿದೆ.',
        },
        whatsapp: {
          body: '{{money amount}} ಅನ್ನು ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆಗೆ ಪಾವತಿಸಲು ನಮಗೆ ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ನಮ್ಮ ಹಣಕಾಸು ತಂಡ ಇದನ್ನು ಪರಿಶೀಲಿಸುತ್ತಿದೆ.',
        },
        push: {
          title: '{{brand.name}}',
          body: '{{money amount}} ಅನ್ನು ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆಗೆ ಪಾವತಿಸಲು ನಮಗೆ ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ನಮ್ಮ ಹಣಕಾಸು ತಂಡ ಇದನ್ನು ಪರಿಶೀಲಿಸುತ್ತಿದೆ.',
        },
        email: {
          subject: '{{brand.name}}: ಪಾವತಿ ವಿಫಲವಾಗಿದೆ',
          body: '<p>{{money amount}} ಅನ್ನು ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆಗೆ ಪಾವತಿಸಲು ನಮಗೆ ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ನಮ್ಮ ಹಣಕಾಸು ತಂಡ ಇದನ್ನು ಪರಿಶೀಲಿಸುತ್ತಿದೆ.</p>',
        },
      },
    },
  },
  // Customer-requested revisions (TP-08): to the vendor and the customer.
  'project.revision_requested': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{#if postContract}}ग्राहक ने अनुबंध के तहत चल रहे काम में बदलाव माँगा है। उनका अनुरोध पढ़ें और, यदि आप सहमत हैं, तो प्रोजेक्ट से बदलाव का प्रस्ताव भेजें।{{else}}ग्राहक ने आपसे संशोधित कोटेशन माँगा है। उनका अनुरोध पढ़ें और प्रोजेक्ट से संशोधित संस्करण भेजें।{{/if}}',
        },
        email: {
          subject: '{{brand.name}}: एक ग्राहक संशोधन चाहते हैं',
          body: '<p>{{#if postContract}}ग्राहक ने अनुबंध के तहत चल रहे काम में बदलाव माँगा है। उनका अनुरोध पढ़ें और, यदि आप सहमत हैं, तो प्रोजेक्ट से बदलाव का प्रस्ताव भेजें।{{else}}ग्राहक ने आपसे संशोधित कोटेशन माँगा है। उनका अनुरोध पढ़ें और प्रोजेक्ट से संशोधित संस्करण भेजें।{{/if}}</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{#if postContract}}ಒಪ್ಪಂದದಡಿಯ ಕೆಲಸದಲ್ಲಿ ಬದಲಾವಣೆಯನ್ನು ಗ್ರಾಹಕರು ಕೇಳಿದ್ದಾರೆ. ಅವರ ವಿನಂತಿಯನ್ನು ಓದಿ, ನೀವು ಒಪ್ಪಿದರೆ ಪ್ರಾಜೆಕ್ಟ್‌ನಿಂದ ಬದಲಾವಣೆಯನ್ನು ಪ್ರಸ್ತಾಪಿಸಿ.{{else}}ಗ್ರಾಹಕರು ನಿಮ್ಮಿಂದ ಪರಿಷ್ಕೃತ ಕೊಟೇಶನ್ ಕೇಳಿದ್ದಾರೆ. ಅವರ ವಿನಂತಿಯನ್ನು ಓದಿ, ಪ್ರಾಜೆಕ್ಟ್‌ನಿಂದ ಪರಿಷ್ಕೃತ ಆವೃತ್ತಿಯನ್ನು ಕಳುಹಿಸಿ.{{/if}}',
        },
        email: {
          subject: '{{brand.name}}: ಗ್ರಾಹಕರು ಪರಿಷ್ಕರಣೆ ಕೇಳುತ್ತಿದ್ದಾರೆ',
          body: '<p>{{#if postContract}}ಒಪ್ಪಂದದಡಿಯ ಕೆಲಸದಲ್ಲಿ ಬದಲಾವಣೆಯನ್ನು ಗ್ರಾಹಕರು ಕೇಳಿದ್ದಾರೆ. ಅವರ ವಿನಂತಿಯನ್ನು ಓದಿ, ನೀವು ಒಪ್ಪಿದರೆ ಪ್ರಾಜೆಕ್ಟ್‌ನಿಂದ ಬದಲಾವಣೆಯನ್ನು ಪ್ರಸ್ತಾಪಿಸಿ.{{else}}ಗ್ರಾಹಕರು ನಿಮ್ಮಿಂದ ಪರಿಷ್ಕೃತ ಕೊಟೇಶನ್ ಕೇಳಿದ್ದಾರೆ. ಅವರ ವಿನಂತಿಯನ್ನು ಓದಿ, ಪ್ರಾಜೆಕ್ಟ್‌ನಿಂದ ಪರಿಷ್ಕೃತ ಆವೃತ್ತಿಯನ್ನು ಕಳುಹಿಸಿ.{{/if}}</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.revision_declined': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'हमारी टीम ने {{#if postContract}}काम में बदलाव{{else}}संशोधित कोटेशन{{/if}} के आपके अनुरोध को देखा है और इसे ठेकेदार तक नहीं भेजा है। कारण पढ़ने के लिए प्रोजेक्ट खोलें।',
        },
        email: {
          subject: '{{brand.name}}: आपके संशोधन अनुरोध के बारे में',
          body: '<p>हमारी टीम ने {{#if postContract}}काम में बदलाव{{else}}संशोधित कोटेशन{{/if}} के आपके अनुरोध को देखा है और इसे ठेकेदार तक नहीं भेजा है। कारण पढ़ने के लिए प्रोजेक्ट खोलें।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: '{{#if postContract}}ಕೆಲಸದಲ್ಲಿ ಬದಲಾವಣೆಗಾಗಿ{{else}}ಪರಿಷ್ಕೃತ ಕೊಟೇಶನ್‌ಗಾಗಿ{{/if}} ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ನಮ್ಮ ತಂಡ ನೋಡಿದೆ ಮತ್ತು ಅದನ್ನು ಗುತ್ತಿಗೆದಾರರಿಗೆ ಕಳುಹಿಸಿಲ್ಲ. ಕಾರಣ ಓದಲು ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ.',
        },
        email: {
          subject: '{{brand.name}}: ನಿಮ್ಮ ಪರಿಷ್ಕರಣೆ ವಿನಂತಿಯ ಬಗ್ಗೆ',
          body: '<p>{{#if postContract}}ಕೆಲಸದಲ್ಲಿ ಬದಲಾವಣೆಗಾಗಿ{{else}}ಪರಿಷ್ಕೃತ ಕೊಟೇಶನ್‌ಗಾಗಿ{{/if}} ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ನಮ್ಮ ತಂಡ ನೋಡಿದೆ ಮತ್ತು ಅದನ್ನು ಗುತ್ತಿಗೆದಾರರಿಗೆ ಕಳುಹಿಸಿಲ್ಲ. ಕಾರಣ ಓದಲು ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.revision_withdrawn': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ग्राहक ने {{#if postContract}}काम में बदलाव{{else}}संशोधित कोटेशन{{/if}} का अपना अनुरोध वापस ले लिया है। इस पर आपको अब कुछ करने की ज़रूरत नहीं है।',
        },
        email: {
          subject: '{{brand.name}}: एक संशोधन अनुरोध वापस लिया गया',
          body: '<p>ग्राहक ने {{#if postContract}}काम में बदलाव{{else}}संशोधित कोटेशन{{/if}} का अपना अनुरोध वापस ले लिया है। इस पर आपको अब कुछ करने की ज़रूरत नहीं है।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ಗ್ರಾಹಕರು {{#if postContract}}ಕೆಲಸದಲ್ಲಿ ಬದಲಾವಣೆಗಾಗಿ{{else}}ಪರಿಷ್ಕೃತ ಕೊಟೇಶನ್‌ಗಾಗಿ{{/if}} ತಮ್ಮ ವಿನಂತಿಯನ್ನು ಹಿಂಪಡೆದಿದ್ದಾರೆ. ಇದರ ಬಗ್ಗೆ ನೀವು ಇನ್ನೇನೂ ಮಾಡಬೇಕಿಲ್ಲ.',
        },
        email: {
          subject: '{{brand.name}}: ಪರಿಷ್ಕರಣೆ ವಿನಂತಿಯನ್ನು ಹಿಂಪಡೆಯಲಾಗಿದೆ',
          body: '<p>ಗ್ರಾಹಕರು {{#if postContract}}ಕೆಲಸದಲ್ಲಿ ಬದಲಾವಣೆಗಾಗಿ{{else}}ಪರಿಷ್ಕೃತ ಕೊಟೇಶನ್‌ಗಾಗಿ{{/if}} ತಮ್ಮ ವಿನಂತಿಯನ್ನು ಹಿಂಪಡೆದಿದ್ದಾರೆ. ಇದರ ಬಗ್ಗೆ ನೀವು ಇನ್ನೇನೂ ಮಾಡಬೇಕಿಲ್ಲ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  'project.change_rejected': {
    hi: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ग्राहक ने आपका प्रस्तावित बदलाव स्वीकार नहीं किया; अनुबंध पहले जैसा ही रहेगा। यदि उन्होंने कोई टिप्पणी छोड़ी है, तो उसे पढ़ने के लिए प्रोजेक्ट खोलें।',
        },
        email: {
          subject: '{{brand.name}}: बदलाव स्वीकार नहीं हुआ',
          body: '<p>ग्राहक ने आपका प्रस्तावित बदलाव स्वीकार नहीं किया; अनुबंध पहले जैसा ही रहेगा। यदि उन्होंने कोई टिप्पणी छोड़ी है, तो उसे पढ़ने के लिए प्रोजेक्ट खोलें।</p><p><a href="{{link}}">प्रोजेक्ट देखें</a></p>',
        },
      },
    },
    kn: {
      category: 'transactional',
      channels: {
        push: {
          title: '{{brand.name}}',
          body: 'ನೀವು ಪ್ರಸ್ತಾಪಿಸಿದ ಬದಲಾವಣೆಯನ್ನು ಗ್ರಾಹಕರು ಒಪ್ಪಿಕೊಂಡಿಲ್ಲ; ಒಪ್ಪಂದ ಹಿಂದಿನಂತೆಯೇ ಇರುತ್ತದೆ. ಅವರು ಟಿಪ್ಪಣಿ ಬಿಟ್ಟಿದ್ದರೆ, ಅದನ್ನು ಓದಲು ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ.',
        },
        email: {
          subject: '{{brand.name}}: ಬದಲಾವಣೆಯನ್ನು ಒಪ್ಪಿಕೊಂಡಿಲ್ಲ',
          body: '<p>ನೀವು ಪ್ರಸ್ತಾಪಿಸಿದ ಬದಲಾವಣೆಯನ್ನು ಗ್ರಾಹಕರು ಒಪ್ಪಿಕೊಂಡಿಲ್ಲ; ಒಪ್ಪಂದ ಹಿಂದಿನಂತೆಯೇ ಇರುತ್ತದೆ. ಅವರು ಟಿಪ್ಪಣಿ ಬಿಟ್ಟಿದ್ದರೆ, ಅದನ್ನು ಓದಲು ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ.</p><p><a href="{{link}}">ಪ್ರಾಜೆಕ್ಟ್ ತೆರೆಯಿರಿ</a></p>',
        },
      },
    },
  },
  // Handoff messages (handoff-notifications.md, FG-10).
  ...HANDOFF_TRANSLATIONS,
};

/**
 * The Hindi and Kannada seeds of the English message seeds that have translations: each keeps its
 * English seed's variables schema and example, under `<key>.hi` / `<key>.kn`.
 */
export function languageSeeds(base: readonly MessageSeed[]): MessageSeed[] {
  return base.flatMap((seed) => {
    const translation = MESSAGE_TRANSLATIONS[seed.key];
    if (!translation) return [];
    return [
      {
        ...seed,
        key: localisedTemplateKey(seed.key, 'hi'),
        name: `${seed.name} (Hindi, draft)`,
        content: translation.hi,
        draft: true,
      },
      {
        ...seed,
        key: localisedTemplateKey(seed.key, 'kn'),
        name: `${seed.name} (Kannada, draft)`,
        content: translation.kn,
        draft: true,
      },
    ];
  });
}
