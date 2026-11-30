// The catalogues client components read (R3-34, docs/design/adaptability.md §9): the namespaces
// of the message files the browser's bundle brings in. The root layout passes a language's pack to
// the client for these namespaces only, so a page does not carry every message of the app in its
// payload; server components translate from the whole pack held on the server.
// test/i18n-client-pack.test.ts keeps the list equal to what client components import.
import type { AppPack } from './catalogue';

export const CLIENT_NAMESPACES: readonly string[] = [
  'accountCommonWidgets',
  'accountStages',
  'accountSupplierDocuments',
  'carePhotoPicker',
  'careWarrantyDocuments',
  'discoverBoards',
  'discoverOwnRoom',
  'discoverSearch',
  'discoverSearchDraft',
  'discoverStyle',
  'discoverVisualiser',
  'errors',
  'libAccountBoqFile',
  'libAccountBoqs',
  'libAccountMaterials',
  'libAccountQuoteComparison',
  'libAccountReferrals',
  'libAccountWarranties',
  'libShopBoardSkips',
  'libShopBuyBox',
  'libShopClientBoardNotices',
  'libShopClientBoards',
  'libShopCompare',
  'libShopDecidedNotices',
  'libShopPhotoSearch',
  'libShopSearch',
  'libShopShareBoardErrors',
  'libShopShareErrors',
  'libShopShareListNotices',
  'libShopSharedCarts',
  'libShopStyleNotices',
  'libShopTakeNotices',
  'libShopValues',
  'libVisualiser',
  'notices',
  'ordersPickupCode',
  'projectsComparison',
  'projectsCustomFields',
  'projectsInspectionFee',
  'projectsNew',
  'projectsPermits',
  'publicShowroom',
  'shopCompare',
  'shopFrame',
  'shopProduct',
  'shopSharedCart',
  'status',
  'tradeAssist',
  'tradeBoards',
  'tradeBoqs',
  'tradeGstr2b',
  'tradeSiteStock',
  'tradeVoice',
  'uiAiNote',
  'uiCamera',
  'uiDevices',
  'uiInstall',
  'uiPush',
];

/** A pack's messages for client components only (null when there is no pack). */
export function clientPack(pack: AppPack | null): AppPack | null {
  if (!pack) return null;
  return Object.fromEntries(
    CLIENT_NAMESPACES.filter((namespace) => Object.hasOwn(pack, namespace)).map(
      (namespace) => [namespace, pack[namespace]!] as const,
    ),
  );
}
