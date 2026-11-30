// The words inside @brand/ui's in-app notification centre (communications.md §7.1, TP-17): the
// list and the unread badge, passed to them as `text`. The keys are the components' own. Apart
// from ui.ts, whose catalogues client components read: these render on the server only.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const uiInbox = defineCatalogue('uiInbox', {
  en: {
    listLabel: 'Your notifications',
    empty: 'Nothing here yet. Messages about your work show here as they arrive.',
    emptyOlder: 'No older notifications.',
    untitled: 'A notification',
    unread: 'New',
    otherApp: 'Opens in {app}',
    markRead: 'Mark as read',
    markReadLabel: 'Mark “{title}” as read',
    markAll: 'Mark all as read',
    pagesLabel: 'More notifications',
    older: 'Older notifications',
    newest: 'Back to the newest',
    unreadCount: '{n} unread',
  },
  hi: {
    listLabel: 'आपकी सूचनाएँ',
    empty: 'अभी यहाँ कुछ नहीं है। आपके काम से जुड़े संदेश आते ही यहाँ दिखेंगे।',
    emptyOlder: 'इससे पुरानी कोई सूचना नहीं है।',
    untitled: 'एक सूचना',
    unread: 'नई',
    otherApp: '{app} में खुलेगी',
    markRead: 'पढ़ा हुआ मार्क करें',
    markReadLabel: '“{title}” को पढ़ा हुआ मार्क करें',
    markAll: 'सभी को पढ़ा हुआ मार्क करें',
    pagesLabel: 'और सूचनाएँ',
    older: 'पुरानी सूचनाएँ',
    newest: 'सबसे नई सूचनाओं पर लौटें',
    unreadCount: '{n} बिना पढ़ी',
  },
  kn: {
    listLabel: 'ನಿಮ್ಮ ಸೂಚನೆಗಳು',
    empty: 'ಇಲ್ಲಿ ಇನ್ನೂ ಏನೂ ಇಲ್ಲ. ನಿಮ್ಮ ಕೆಲಸದ ಬಗ್ಗೆ ಸಂದೇಶಗಳು ಬಂದಂತೆ ಇಲ್ಲಿ ಕಾಣಿಸುತ್ತವೆ.',
    emptyOlder: 'ಇದಕ್ಕಿಂತ ಹಳೆಯ ಸೂಚನೆಗಳಿಲ್ಲ.',
    untitled: 'ಒಂದು ಸೂಚನೆ',
    unread: 'ಹೊಸದು',
    otherApp: '{app} ನಲ್ಲಿ ತೆರೆಯುತ್ತದೆ',
    markRead: 'ಓದಲಾಗಿದೆ ಎಂದು ಗುರುತಿಸಿ',
    markReadLabel: '“{title}” ಓದಲಾಗಿದೆ ಎಂದು ಗುರುತಿಸಿ',
    markAll: 'ಎಲ್ಲವನ್ನೂ ಓದಲಾಗಿದೆ ಎಂದು ಗುರುತಿಸಿ',
    pagesLabel: 'ಇನ್ನಷ್ಟು ಸೂಚನೆಗಳು',
    older: 'ಹಳೆಯ ಸೂಚನೆಗಳು',
    newest: 'ಹೊಸ ಸೂಚನೆಗಳಿಗೆ ಹಿಂತಿರುಗಿ',
    unreadCount: '{n} ಓದದವು',
  },
});
