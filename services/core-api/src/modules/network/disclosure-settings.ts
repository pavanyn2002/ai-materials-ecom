// What a vendor or seller must disclose to customers (consumer-protection-2026.md CP1, CP2, §4;
// plan TC-01): whether its own customer care is required before it submits, and how much
// of an unregistered vendor's address its public page shows. Both are the lawyer's to confirm
// (design Q2, Q3): immediate, two people.
import { boolean, defineSetting, enumOf } from '../settings';

const disclosure = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'config:manage',
  scopes: ['default'],
  public: false,
  group: 'Network › Disclosure',
} as const;

export const REQUIRE_CARE_CONTACT = defineSetting({
  ...disclosure,
  key: 'network.disclosure.require_care_contact',
  type: boolean(),
  unit: 'flag',
  // Off as shipped, so existing parties and flows are unchanged; the shipped defaults turn it on (CP1).
  default: false,
  label: 'Own customer care required',
  help: "On: a vendor or seller cannot submit its application without its own customer-care phone or email, and an unregistered vendor not without the address it works from. Off (as shipped): both are asked for and shown when given; the platform's support desk is shown always. Default configuration: on. Lawyer to confirm.",
});

/** How an unregistered vendor's address shows on its public page (CP2, design Q2). */
export const UNREGISTERED_ADDRESS_SHOWN = ['full', 'locality'] as const;
export type UnregisteredAddressShown = (typeof UNREGISTERED_ADDRESS_SHOWN)[number];

export const UNREGISTERED_ADDRESS = defineSetting({
  ...disclosure,
  key: 'network.disclosure.unregistered_address',
  type: enumOf(UNREGISTERED_ADDRESS_SHOWN),
  unit: 'choice',
  default: 'full',
  label: "Unregistered vendor's address shown",
  help: "How much of an unregistered vendor's address its public page shows: full (as shipped, as the rule reads its geographic address) or locality (city, state and PIN code only, as the address is often a home). Registered parties show their GST registration's address in full. Lawyer to confirm.",
});

export const disclosureSettings = [REQUIRE_CARE_CONTACT, UNREGISTERED_ADDRESS] as const;
