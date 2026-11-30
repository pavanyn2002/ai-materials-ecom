// A business's own addresses on the web (docs/design/purchasing.md P6, TD-01/TD-04;
// procurement-screens.md, FS-02): the page's link and who in the business changes them (Identity's
// `org:addresses:manage`, the owner's). Pure: unit-tested.

/** Business roles that add, change and archive its addresses (Identity's roles.ts). */
const MANAGING_ROLES = new Set(['owner']);
export const mayManageAddresses = (role: string) => MANAGING_ROLES.has(role);

export const businessAddressesHref = (orgId: string) =>
  `/account/purchases/addresses?${new URLSearchParams({ for: orgId }).toString()}`;
