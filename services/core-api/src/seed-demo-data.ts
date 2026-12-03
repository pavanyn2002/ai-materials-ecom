// Staging's synthetic data (docs/design/adaptability.md §10.4, R3-39): who may seed, and the demo
// leads, made from a seed number so every run makes the same ones. Nothing here is a real
// person's: names come from short fixed lists, every email is at `demo.example` (a reserved
// domain, RFC 2606: nothing is ever delivered there), and phone numbers come only from a block
// the owner names (D44: numbers the company holds, as ADR-0021's OTP test contacts), so a message
// an automation sends reaches nobody else. Without a block, no lead is made. Pure.

import { partOn, productOn, type Edition } from '@platform/kernel';

/** Every demo email's domain: reserved, never delivered. */
export const DEMO_EMAIL_DOMAIN = 'demo.example';
/** Leads made by default; at most 1,000 (three digits after the block). */
export const DEMO_LEADS = 40;
export const MAX_DEMO_LEADS = 1_000;
/** The default seed number: the same staging data on every run. */
export const DEMO_SEED = 20_261_027;
/** A phone block: +91 and a mobile's first seven digits; each lead adds three. */
export const PHONE_BLOCK = /^\+91[6-9]\d{6}$/;

/**
 * Why the demo seed must not run here, or null: it runs on staging, or on a developer's stack
 * that is not production. Production (APP_ENV=production, or NODE_ENV=production without
 * APP_ENV=staging) is refused, so a production task without APP_ENV is refused too (ADR-0021).
 */
export function demoSeedRefusal(env: {
  APP_ENV?: string | undefined;
  NODE_ENV?: string | undefined;
}): string | null {
  const app = env.APP_ENV ?? 'development';
  if (app === 'staging') return null;
  if (app === 'development' && env.NODE_ENV !== 'production') return null;
  const where = `APP_ENV=${app}, NODE_ENV=${env.NODE_ENV ?? 'unset'}`;
  return `seed:demo writes synthetic data on staging or a developer's stack only (${where})`;
}

/**
 * What the demo seed makes in an edition (docs/design/editions.md §2.2, E7): the shop's starting
 * categories and freight's GST rate (Materials: products, logistics) and the stage templates
 * (Projects) only where the edition has them; the cities, approval policies and leads in every one.
 */
export function demoSeedParts(edition: Edition): { shop: boolean; stageTemplates: boolean } {
  return {
    shop: partOn(edition, 'catalogue.products') && partOn(edition, 'logistics'),
    stageTemplates: productOn(edition, 'projects'),
  };
}

/** A small deterministic generator (mulberry32): the same seed, the same sequence. */
export function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Synthetic people: common first names with plainly made-up family names. */
const FIRST_NAMES = [
  'Aarav',
  'Ananya',
  'Arjun',
  'Diya',
  'Farah',
  'Gopal',
  'Isha',
  'Kabir',
  'Lakshmi',
  'Meera',
  'Nikhil',
  'Pooja',
  'Rahul',
  'Sana',
  'Tara',
  'Varun',
] as const;
const LAST_NAMES = ['Demo', 'Example', 'Sample', 'Testwala', 'Placeholder', 'Fixture'] as const;
/** Cities and their PIN prefixes; the rest of the PIN is drawn. */
const PLACES = [
  { city: 'Bengaluru', prefix: '560' },
  { city: 'Mysuru', prefix: '570' },
  { city: 'Hyderabad', prefix: '500' },
  { city: 'Chennai', prefix: '600' },
] as const;
const NEEDS = [
  'Modular kitchen for a two-bedroom flat (demo data)',
  'Bathroom waterproofing before the monsoon (demo data)',
  'Full interiors for a new villa (demo data)',
  'Repainting a three-bedroom apartment (demo data)',
  'False ceiling and lighting in the living room (demo data)',
  'Flooring change in two bedrooms (demo data)',
] as const;
const CHANNELS = ['walk_in', 'referral', 'call'] as const;

export interface DemoLead {
  /** The same contact twice adds nothing (crm.md): reruns change nothing. */
  ref: string;
  channel: (typeof CHANNELS)[number];
  name: string;
  email: string;
  phone: string;
  city: string;
  pincode: string;
  message: string;
}

/** `count` synthetic leads from `seed`, numbered within the phone block. Pure. */
export function demoLeads(input: { seed: number; count: number; phoneBlock: string }): DemoLead[] {
  if (!PHONE_BLOCK.test(input.phoneBlock)) {
    throw new Error('DEMO_PHONE_BLOCK is +91 and a mobile number’s first seven digits');
  }
  if (!Number.isInteger(input.count) || input.count < 0 || input.count > MAX_DEMO_LEADS) {
    throw new Error(`at most ${MAX_DEMO_LEADS} demo leads`);
  }
  const next = generator(input.seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
  return Array.from({ length: input.count }, (_, i) => {
    const first = pick(FIRST_NAMES);
    const last = pick(LAST_NAMES);
    const place = pick(PLACES);
    const number = String(i).padStart(3, '0');
    return {
      ref: `demo:${input.seed}:lead:${number}`,
      channel: pick(CHANNELS),
      name: `${first} ${last}`,
      email: `${first}.${last}.${number}@${DEMO_EMAIL_DOMAIN}`.toLowerCase(),
      phone: `${input.phoneBlock}${number}`,
      city: place.city,
      pincode: `${place.prefix}${String(1 + Math.floor(next() * 99)).padStart(3, '0')}`,
      message: pick(NEEDS),
    };
  });
}
