// A guest's moodboard as it moves into the account (lib/storefront/boards.ts): the board's name.
// Hindi and Kannada: machine drafts for the owner's translator to review (REVIEW_STATUS).
import { defineCatalogue } from '../catalogue';

export const libShopBoards = defineCatalogue('libShopBoards', {
  en: {
    guestBoardName: 'Saved before you signed in',
  },
  hi: {
    guestBoardName: 'साइन इन से पहले सहेजा गया',
  },
  kn: {
    guestBoardName: 'ಸೈನ್ ಇನ್ ಮಾಡುವ ಮೊದಲು ಉಳಿಸಿದ್ದು',
  },
});
