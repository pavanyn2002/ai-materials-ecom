import { fileURLToPath } from 'node:url';
import {
  mockAiProvider,
  mockTranscription,
  type MockAiProvider,
  type MockTranscription,
} from '@platform/ai';
import type { ApiKeyPrincipal, AuthzOptions, Principal } from '@platform/authz';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import {
  createServiceDb,
  migrateService,
  provisionService,
  type ServiceDb,
} from '@platform/db-kit';
import { createLogger } from '@platform/kernel/logger';
import {
  fakeClock,
  injectFetch,
  startPostgres,
  type FakeClock,
  type TestPostgres,
} from '@platform/testing';
import { eq, sql } from 'drizzle-orm';
import pg from 'pg';
import {
  buildApp,
  createCoreCustomise,
  createCoreSettings,
  type CoreApiDeps,
  type OwnAddress,
} from '../src/app';
import { mockGstServices } from '../src/modules/gst';
import { memoryMediaStore } from '../src/modules/media';
import {
  R1_TRADES,
  type BillingGateway,
  type BillingRequest,
  type BillingSubscription,
} from '../src/modules/network';
import { DEFAULT_ROOMS, DEFAULT_STYLES } from '../src/modules/growth';
import { AppError, newId } from '@platform/kernel';
import {
  mockVerificationProvider,
  type MoneyGateway,
  type Onboarding,
  type PaymentLink,
  type PayoutGateway,
  type PayoutStatus,
  type Statement,
} from '../src/modules/network';
import { mockVideoMeetings } from '../src/modules/scheduling';
import { ledgerUnavailable, type CustomerLedger } from '../src/modules/statement';
import { mockCallTracking, mockLeadAds } from '../src/modules/crm';
import { mockInvoiceFinancePartner, mockLendingPartner } from '../src/modules/financing';
import { instalmentPaise } from '../src/modules/pricing';
import { configValues } from '../src/modules/settings';
import type { WebhookRequest, WebhookResponse } from '../src/modules/automations';
import { isMissingFile } from '../src/editions/load';
import { AI_TEST_PROMPTS } from './ai-fixtures';
import { fakeServiceParts } from './privacy-fakes';
import type {
  EarnedSupply,
  HoldInvoice,
  HoldView,
  MilestoneBreakdown,
  MilestonePayments,
} from '../src/modules/payments-client';

const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));
const START = new Date('2026-10-13T06:00:00.000Z');

export const ORG_A = 'org_01M4T00000000000000000000A';
export const ORG_B = 'org_01M4T00000000000000000000B';
/** Two more vendor organisations, for shortlists of three (projects.md). */
export const ORG_V2 = 'org_01M4T0000000000000000000V2';
export const ORG_V3 = 'org_01M4T0000000000000000000V3';
export const ORG_C = 'org_01M4T00000000000000000000C';
/** A design firm's trade account (docs/design/trade-accounts.md). */
export const ORG_T = 'org_01M4T00000000000000000000T';

/** Fixed principals behind fixed tokens; Identity's real authentication is tested in Identity. */
export const PRINCIPALS: Record<string, Principal> = {
  'staff-admin': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000000STAFF',
    sessionId: 'ses_1',
    roles: ['admin'],
    permissions: [
      // The CMS's publish check on gallery consent (compliance.md §4).
      'content:publish',
      'crm:read',
      'crm:manage',
      'crm:admin',
      'templates:read',
      'templates:manage',
      'templates:publish',
      'pricing:read',
      'pricing:manage',
      'pricing:market_rates:refresh',
      'promotions:manage',
      // Sellers' sponsored campaigns and their monthly statements (sponsored-placement.md §7).
      'ads:read',
      'ads:manage',
      'ads:invoices:issue',
      'growth:read',
      'growth:manage',
      // {Brand} Certified's practical checks (certification.md B5).
      'growth:certification:check',
      'network:read',
      'network:manage',
      'catalogue:read',
      'catalogue:manage',
      'scheduling:read',
      'scheduling:manage',
      'projects:read',
      'projects:manage',
      'projects:disputes:resolve',
      // Naming a project's internal owner (projects.md §11, TP-13).
      'projects:owners:assign',
      'commerce:read',
      'commerce:manage',
      'commerce:claims:resolve',
      'logistics:read',
      'logistics:manage',
      'reviews:read',
      'reviews:moderate',
      'feedback:read',
      'audit:read',
      'support:read',
      'support:manage',
      'aftersales:read',
      'aftersales:manage',
      'aftersales:plans:manage',
      'ai:read',
      'ai:manage',
      'network:trades:classify',
      'projects:plans:configure',
      // The city registry (cities.md §4).
      'cities:read',
      'cities:manage',
    ],
  },
  /** Ops working in Hyderabad only (cities.md C7): the queues hold its work alone. */
  'staff-hyderabad': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000000HYDOPS',
    sessionId: 'ses_hyd',
    roles: ['ops'],
    permissions: [
      'projects:read',
      'projects:manage',
      'projects:owners:assign',
      'commerce:read',
      'commerce:manage',
      'logistics:read',
      'cities:read',
    ],
    cities: ['hyderabad'],
  },
  /**
   * An admin and support person working in Bengaluru only (cities.md C7, I9): the registry is not
   * theirs to change, and the work tickets and returns reach is theirs only in Bengaluru.
   */
  'staff-bengaluru': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000000BLROPS',
    sessionId: 'ses_blr',
    roles: ['admin'],
    permissions: [
      'projects:read',
      'commerce:read',
      'logistics:read',
      'support:read',
      'support:manage',
      'feedback:read',
      'cities:read',
      'cities:manage',
    ],
    cities: ['bengaluru'],
  },
  /** Ops who see the practical checks but may not take their steps (certification.md B5). */
  'staff-growth-reader': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000000GREADER',
    sessionId: 'ses_growth_reader',
    roles: ['support'],
    permissions: ['growth:read'],
  },
  /** The owner of another vendor business, for certification's isolation (certification.md §4). */
  'cert-owner-b': {
    kind: 'user',
    userId: 'usr_01M4T000000000000000CERTB1',
    sessionId: 'ses_cert_b',
    activeOrg: { id: ORG_B, kind: 'vendor', role: 'owner' },
    memberships: [{ orgId: ORG_B, kind: 'vendor', role: 'owner' }],
    permissions: ['org:read', 'org:network:read', 'org:network:manage'],
  },
  /** Another contractor's owner, for job costing's isolation (job-costing.md J9). */
  'money-owner-b': {
    kind: 'user',
    userId: 'usr_01M4T00000000000000000MNYB',
    sessionId: 'ses_money_b',
    activeOrg: { id: ORG_B, kind: 'vendor', role: 'owner' },
    memberships: [{ orgId: ORG_B, kind: 'vendor', role: 'owner' }],
    permissions: ['org:read', 'org:money:read', 'org:money:manage'],
  },
  /** A second Ops member who confirms practical checks (certification.md B5). */
  'staff-cert-second': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000CERTSEC2',
    sessionId: 'ses_cert2',
    roles: ['ops'],
    permissions: ['growth:read', 'growth:certification:check'],
  },
  /** A second Ops member who decides claims, for the four-eyes rule (R1-52, SVC-8). */
  'staff-claims-second': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000000CLAIMS2',
    sessionId: 'ses_claims2',
    roles: ['ops'],
    permissions: ['commerce:read', 'commerce:claims:resolve'],
  },
  /** Ops with the seller's steps but not claim decisions (R1-52, SVC-8). */
  'staff-commerce-manager': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000COMMERCE',
    sessionId: 'ses_commerce',
    roles: ['ops'],
    permissions: ['commerce:read', 'commerce:manage'],
  },
  'staff-support': {
    kind: 'staff',
    userId: 'usr_01M4T000000000000000SUPPRT',
    sessionId: 'ses_2',
    roles: ['support'],
    permissions: [
      'templates:read',
      'network:read',
      'catalogue:read',
      'scheduling:read',
      'crm:read',
      'projects:read',
      'commerce:read',
      'logistics:read',
      'reviews:read',
      'feedback:read',
      'support:read',
      'support:manage',
      'aftersales:read',
      'aftersales:manage',
      'aftersales:plans:manage',
    ],
  },
  'org-owner': {
    kind: 'user',
    userId: 'usr_01M4T0000000000000000OWNER',
    sessionId: 'ses_3',
    activeOrg: { id: ORG_A, kind: 'vendor', role: 'owner' },
    memberships: [{ orgId: ORG_A, kind: 'vendor', role: 'owner' }],
    permissions: [
      'org:read',
      'org:manage',
      'org:templates:read',
      'org:templates:manage',
      'org:network:read',
      'org:network:manage',
      'org:scheduling:read',
      'org:scheduling:manage',
      'org:projects:read',
      'org:projects:manage',
      // A real owner holds the team's permissions too (pro-team.md §3).
      'org:projects:quote',
      'org:projects:site',
      'org:network:own_check',
      'org:crew:manage',
      'org:money:read',
      'org:money:manage',
      // The off-platform toolkit (toolkit.md Q1).
      'org:toolkit:read',
      'org:toolkit:manage',
    ],
  },
  ...Object.fromEntries(
    [
      ['vendor-two', ORG_V2, 'usr_01M4T000000000000000VNDR02'],
      ['vendor-three', ORG_V3, 'usr_01M4T000000000000000VNDR03'],
    ].map(([name, orgId, userId]) => [
      name,
      {
        kind: 'user',
        userId,
        sessionId: `ses_${name}`,
        activeOrg: { id: orgId, kind: 'vendor', role: 'owner' },
        memberships: [{ orgId, kind: 'vendor', role: 'owner' }],
        permissions: [
          'org:read',
          'org:manage',
          'org:templates:read',
          'org:templates:manage',
          'org:projects:read',
          'org:projects:manage',
          'org:projects:quote',
          'org:projects:site',
          // Another vendor's toolkit, for its isolation (toolkit.md K1).
          'org:toolkit:read',
          'org:toolkit:manage',
          'org:money:read',
          'org:money:manage',
        ],
      } as Principal,
    ]),
  ),
  /** The same person as `org-owner`, working in another organisation. */
  'org-owner-elsewhere': {
    kind: 'user',
    userId: 'usr_01M4T0000000000000000OWNER',
    sessionId: 'ses_3b',
    activeOrg: { id: ORG_B, kind: 'vendor', role: 'owner' },
    memberships: [
      { orgId: ORG_A, kind: 'vendor', role: 'owner' },
      { orgId: ORG_B, kind: 'vendor', role: 'owner' },
    ],
    permissions: [
      'org:templates:read',
      'org:templates:manage',
      'org:projects:read',
      'org:projects:manage',
      'org:projects:quote',
      'org:projects:site',
    ],
  },
  'org-member': {
    kind: 'user',
    userId: 'usr_01M4T000000000000000MEMBER',
    sessionId: 'ses_4',
    activeOrg: { id: ORG_A, kind: 'vendor', role: 'member' },
    memberships: [{ orgId: ORG_A, kind: 'vendor', role: 'member' }],
    permissions: ['org:templates:read', 'org:network:read', 'org:scheduling:read'],
  },
  // A vendor's team (pro-team.md §3): Identity's matrix for each role, in ORG_A.
  ...Object.fromEntries(
    (
      [
        [
          'estimator',
          'usr_01M4T000000000000000ESTMTR',
          [
            'org:templates:read',
            'org:scheduling:read',
            'org:projects:quote',
            'org:toolkit:read',
            'org:toolkit:manage',
          ],
        ],
        [
          'supervisor',
          'usr_01M4T00000000000000SVPRVSR',
          ['org:templates:read', 'org:scheduling:read', 'org:projects:site', 'org:crew:manage'],
        ],
        ['accountant', 'usr_01M4T000000000000000ACCTNT', ['org:money:read', 'org:toolkit:read']],
      ] as const
    ).map(([role, userId, own]) => [
      `org-${role}`,
      {
        kind: 'user',
        userId,
        sessionId: `ses_${role}`,
        activeOrg: { id: ORG_A, kind: 'vendor', role },
        memberships: [{ orgId: ORG_A, kind: 'vendor', role }],
        permissions: [
          'org:read',
          'org:network:read',
          'org:network:own_check',
          'org:projects:read',
          ...own,
        ],
      } as Principal,
    ]),
  ),
  'seller-owner': {
    kind: 'user',
    userId: 'usr_01M4T00000000000000SELLER',
    sessionId: 'ses_7',
    activeOrg: { id: ORG_B, kind: 'seller', role: 'owner' },
    memberships: [{ orgId: ORG_B, kind: 'seller', role: 'owner' }],
    permissions: [
      'org:network:read',
      'org:network:manage',
      'org:orders:read',
      'org:orders:manage',
      // Its locations, offers and stock (docs/design/offers.md Q9).
      'org:offers:manage',
      // The driver's pickup code (pickup-otp.md Q2).
      'org:pickups:confirm',
      // The counter (seller-pos.md Q1).
      'org:pos:sell',
      'org:pos:manage',
      // API keys, webhooks and Tally (seller-api.md Q1).
      'org:integrations:manage',
    ],
  },
  /** The anchor seller's member: orders and counts, never money (seller-hub.md Q4). */
  'seller-member': {
    kind: 'user',
    userId: 'usr_01M4T000000000000SELLERMEM',
    sessionId: 'ses_7m',
    activeOrg: { id: ORG_B, kind: 'seller', role: 'member' },
    memberships: [{ orgId: ORG_B, kind: 'seller', role: 'member' }],
    permissions: ['org:network:read', 'org:orders:read', 'org:pickups:confirm', 'org:pos:sell'],
  },
  /** The anchor seller's owner as Seller Hub's money pages see them. */
  'seller-books': {
    kind: 'user',
    userId: 'usr_01M4T00000000000000SELLER',
    sessionId: 'ses_7b',
    activeOrg: { id: ORG_B, kind: 'seller', role: 'owner' },
    memberships: [{ orgId: ORG_B, kind: 'seller', role: 'owner' }],
    permissions: ['org:network:read', 'org:orders:read', 'org:money:read'],
  },
  /** The anchor seller's owner with its money (supplier-credit.md D3, D10): credit accounts and payments. */
  'seller-credit': {
    kind: 'user',
    userId: 'usr_01M4T00000000000000SELLER',
    sessionId: 'ses_7c',
    activeOrg: { id: ORG_B, kind: 'seller', role: 'owner' },
    memberships: [{ orgId: ORG_B, kind: 'seller', role: 'owner' }],
    permissions: ['org:network:read', 'org:orders:read', 'org:money:read', 'org:money:manage'],
  },
  /** A member of the anchor seller who manages its money but is no owner (supplier-credit.md Q6). */
  'seller-credit-clerk': {
    kind: 'user',
    userId: 'usr_01M4T000000000000SELLERCLK',
    sessionId: 'ses_7k',
    activeOrg: { id: ORG_B, kind: 'seller', role: 'member' },
    memberships: [{ orgId: ORG_B, kind: 'seller', role: 'member' }],
    permissions: ['org:network:read', 'org:orders:read', 'org:money:read', 'org:money:manage'],
  },
  /** The second seller's owner bidding on RFQs (rfqs.md §4). */
  'seller-two-owner': {
    kind: 'user',
    userId: 'usr_01M4T0000000000000SELLER2',
    sessionId: 'ses_7u',
    activeOrg: { id: 'org_01M4T00000000000000000SEC2', kind: 'seller', role: 'owner' },
    memberships: [{ orgId: 'org_01M4T00000000000000000SEC2', kind: 'seller', role: 'owner' }],
    permissions: [
      'org:network:read',
      'org:orders:read',
      'org:orders:manage',
      'org:offers:manage',
      'org:pos:sell',
      'org:pos:manage',
      'org:integrations:manage',
    ],
  },
  /** The second seller's owner (marketplace-fixtures.ts SELLER_TWO). */
  'seller-two-books': {
    kind: 'user',
    userId: 'usr_01M4T0000000000000SELLER2',
    sessionId: 'ses_7t',
    activeOrg: { id: 'org_01M4T00000000000000000SEC2', kind: 'seller', role: 'owner' },
    memberships: [{ orgId: 'org_01M4T00000000000000000SEC2', kind: 'seller', role: 'owner' }],
    permissions: ['org:network:read', 'org:orders:read', 'org:money:read'],
  },
  'household-owner': {
    kind: 'user',
    userId: 'usr_01M4T0000000000000000HOUSE',
    sessionId: 'ses_8',
    activeOrg: { id: ORG_C, kind: 'household', role: 'owner' },
    memberships: [{ orgId: ORG_C, kind: 'household', role: 'owner' }],
    permissions: ['org:network:read', 'org:network:manage'],
  },
  /** The household's owner, who also runs a design firm with a trade account (trade-accounts.md). */
  'trade-owner': {
    kind: 'user',
    userId: 'usr_01M4T0000000000000000HOUSE',
    sessionId: 'ses_trade',
    activeOrg: { id: ORG_T, kind: 'trade_buyer', role: 'owner' },
    memberships: [
      { orgId: ORG_C, kind: 'household', role: 'owner' },
      { orgId: ORG_T, kind: 'trade_buyer', role: 'owner' },
    ],
    permissions: [
      'org:read',
      'org:manage',
      'org:network:read',
      'org:network:manage',
      'org:money:read',
      // Its trade credit line (trade-credit.md §5).
      'org:money:manage',
      // Its purchases (purchasing.md P1, P5): an owner prepares and places them.
      'org:purchases:read',
      'org:purchases:prepare',
      'org:purchases:place',
      'org:purchases:approve',
      'org:purchases:receive',
      // Its sites' stock (site-inventory.md S11): owners keep it.
      'org:stock:keep',
    ],
  },
  /** The design firm's second owner (trade-credit.md: who accepts a line's terms). */
  'trade-partner': {
    kind: 'user',
    userId: 'usr_01M4T000000000000000PARTNR',
    sessionId: 'ses_trade_partner',
    activeOrg: { id: ORG_T, kind: 'trade_buyer', role: 'owner' },
    memberships: [{ orgId: ORG_T, kind: 'trade_buyer', role: 'owner' }],
    permissions: [
      'org:read',
      'org:network:read',
      'org:money:read',
      'org:money:manage',
      'org:purchases:read',
      'org:purchases:prepare',
      'org:purchases:place',
      'org:purchases:approve',
      'org:purchases:receive',
      // Its sites' stock (site-inventory.md S11): owners keep it.
      'org:stock:keep',
    ],
  },
  /** A member of the design firm, not an owner: no money (trade-extras.md E2). */
  'trade-member': {
    kind: 'user',
    userId: 'usr_01M4T00000000000000TMEMBER',
    sessionId: 'ses_trade_member',
    activeOrg: { id: ORG_T, kind: 'trade_buyer', role: 'member' },
    memberships: [{ orgId: ORG_T, kind: 'trade_buyer', role: 'member' }],
    permissions: ['org:read', 'org:network:read', 'org:purchases:read'],
  },
  /** The design firm's purchaser (purchasing.md P1): prepares its BOQs and sites, no money. */
  'trade-purchaser': {
    kind: 'user',
    userId: 'usr_01M4T000000000000000PRCHSR',
    sessionId: 'ses_trade_purchaser',
    activeOrg: { id: ORG_T, kind: 'trade_buyer', role: 'purchaser' },
    memberships: [{ orgId: ORG_T, kind: 'trade_buyer', role: 'purchaser' }],
    permissions: ['org:read', 'org:addresses:read', 'org:purchases:read', 'org:purchases:prepare'],
  },
  /** The design firm's receiver at its sites (goods-receiving.md R3): records what arrived. */
  'trade-receiver': {
    kind: 'user',
    userId: 'usr_01M4T000000000000000RCVR01',
    sessionId: 'ses_trade_receiver',
    activeOrg: { id: ORG_T, kind: 'trade_buyer', role: 'receiver' },
    memberships: [{ orgId: ORG_T, kind: 'trade_buyer', role: 'receiver' }],
    permissions: ['org:read', 'org:addresses:read', 'org:purchases:read', 'org:purchases:receive'],
  },
  /** The design firm's store custodian (site-inventory.md S11): keeps its sites' stock. */
  'trade-custodian': {
    kind: 'user',
    userId: 'usr_01M4T000000000000000CSTDN1',
    sessionId: 'ses_trade_custodian',
    activeOrg: { id: ORG_T, kind: 'trade_buyer', role: 'custodian' },
    memberships: [{ orgId: ORG_T, kind: 'trade_buyer', role: 'custodian' }],
    permissions: ['org:read', 'org:addresses:read', 'org:purchases:read', 'org:stock:keep'],
  },
  /** An owner of machines for hire (equipment-rental.md §4, TX-06): the anchor seller's owner. */
  'rental-owner': {
    kind: 'user',
    userId: 'usr_01M4T0000000000000RENTAL1',
    sessionId: 'ses_rental1',
    activeOrg: { id: ORG_B, kind: 'seller', role: 'owner' },
    memberships: [{ orgId: ORG_B, kind: 'seller', role: 'owner' }],
    permissions: ['org:read', 'org:rentals:manage'],
  },
  /** Another owner of machines, in the second seller's organisation. */
  'rental-owner-two': {
    kind: 'user',
    userId: 'usr_01M4T0000000000000RENTAL2',
    sessionId: 'ses_rental2',
    activeOrg: { id: 'org_01M4T00000000000000000SEC2', kind: 'seller', role: 'owner' },
    memberships: [{ orgId: 'org_01M4T00000000000000000SEC2', kind: 'seller', role: 'owner' }],
    permissions: ['org:read', 'org:rentals:manage'],
  },
  /** The anchor seller's owner with its money (lender-financing.md Q5, TX-05). */
  'seller-financier': {
    kind: 'user',
    userId: 'usr_01M4T00000000000000SELLER',
    sessionId: 'ses_7f',
    activeOrg: { id: ORG_B, kind: 'seller', role: 'owner' },
    memberships: [{ orgId: ORG_B, kind: 'seller', role: 'owner' }],
    permissions: ['org:read', 'org:orders:read', 'org:money:read', 'org:money:manage'],
  },
  /** The second seller's owner with its money. */
  'seller-two-financier': {
    kind: 'user',
    userId: 'usr_01M4T0000000000000SELLER2',
    sessionId: 'ses_7g',
    activeOrg: { id: 'org_01M4T00000000000000000SEC2', kind: 'seller', role: 'owner' },
    memberships: [{ orgId: 'org_01M4T00000000000000000SEC2', kind: 'seller', role: 'owner' }],
    permissions: ['org:read', 'org:orders:read', 'org:money:read', 'org:money:manage'],
  },
  'svc-comms': {
    kind: 'service',
    clientId: 'svc_comms',
    // WhatsApp applications as drafts (whatsapp-onboarding.md §4).
    permissions: ['templates:read', 'network:drafts:write'],
  },
  'svc-workers': { kind: 'service', clientId: 'svc_workers', permissions: ['media:process'] },
  'svc-renderer': { kind: 'service', clientId: 'svc_renderer', permissions: ['media:render'] },
  /** The search indexer (docs/design/search.md §6). */
  'svc-search': { kind: 'service', clientId: 'svc_search', permissions: ['catalogue:export'] },
  /** The storefront's server reporting what it showed (docs/design/seller-analytics.md A3). */
  'svc-web': { kind: 'service', clientId: 'svc_web', permissions: ['storefront:signals'] },
  /** A staff session that somehow holds the export permission: still refused (service only). */
  'staff-exporter': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000EXPORTER',
    sessionId: 'ses_exporter',
    roles: ['ops'],
    permissions: ['catalogue:export'],
  },
  'staff-ops': {
    kind: 'staff',
    userId: 'usr_01M4T000000000000000000OPS',
    sessionId: 'ses_5',
    roles: ['ops'],
    permissions: ['media:read', 'network:read', 'network:manage', 'ai:read'],
  },
  /** A second Ops member for projects' two-person decisions (R1-52, SVC-8). */
  'staff-projects-second': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000PROJECT2',
    sessionId: 'ses_projects2',
    roles: ['ops'],
    permissions: ['projects:read', 'projects:manage', 'projects:disputes:resolve'],
  },
  /** An admin in the Settings console (docs/design/configuration.md §4). */
  'staff-settings': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000SETTINGS',
    sessionId: 'ses_settings',
    roles: ['admin'],
    permissions: [
      'config:read',
      'config:manage',
      'config:activate',
      'commerce:manage',
      'growth:manage',
    ],
  },
  /** An admin drafting definitions (adaptability.md §3); also a second person. */
  'staff-customise': {
    kind: 'staff',
    userId: 'usr_01M4T000000000000CUSTOMISE',
    sessionId: 'ses_customise',
    roles: ['admin'],
    permissions: [
      'customise:read',
      'customise:manage',
      'approvals:policies:manage',
      'webhooks:manage',
      'config:activate',
    ],
  },
  /** Another admin: the second person for the first one's definitions (A2). */
  'staff-customise-second': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000CUSTOMISE2',
    sessionId: 'ses_customise2',
    roles: ['admin'],
    permissions: [
      'customise:read',
      'customise:manage',
      'approvals:policies:manage',
      'config:activate',
    ],
  },
  /** Approval policies' approvers (adaptability.md §6.2): a second promotions manager. */
  'staff-promotions-second': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000000PRMSEC2',
    sessionId: 'ses_promotions2',
    roles: ['ops'],
    permissions: ['pricing:read', 'promotions:manage'],
  },
  /** Finance as a policy's second approver, holding no Ops permission of the process. */
  /** Support reading a project's files with its invoices (projects.md §16, TP-18). */
  'staff-project-money': {
    kind: 'staff',
    userId: 'usr_01M4T000000000000000PRJMNY',
    sessionId: 'ses_project_money',
    roles: ['support'],
    permissions: ['projects:read', 'payments:invoice:read'],
  },
  'staff-finance-approver': {
    kind: 'staff',
    userId: 'usr_01M4T000000000000000FNAPRV',
    sessionId: 'ses_finance_approver',
    roles: ['finance'],
    permissions: ['finance:reconciliation:read'],
  },
  /** Another Network Ops member: neither creator nor submitter of the applications (SVC-8). */
  'staff-network-second': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000000NETWRK2',
    sessionId: 'ses_network2',
    roles: ['ops'],
    permissions: ['network:read', 'network:manage'],
  },
  /**
   * An admin moving configuration between deployments (adaptability.md §10.1): definitions and
   * settings read, drafted and activated.
   */
  'staff-packages': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000PACKAGES',
    sessionId: 'ses_packages',
    roles: ['admin'],
    permissions: [
      'customise:read',
      'customise:manage',
      'approvals:policies:manage',
      'webhooks:manage',
      'config:read',
      'config:activate',
    ],
  },
  /** Another admin: the second person for the first one's imports (A2). */
  'staff-packages-second': {
    kind: 'staff',
    userId: 'usr_01M4T000000000000PACKAGES2',
    sessionId: 'ses_packages2',
    roles: ['admin'],
    permissions: [
      'customise:read',
      'customise:manage',
      'approvals:policies:manage',
      'config:read',
      'config:activate',
    ],
  },
  /**
   * The admin who runs `pnpm kit:apply --api` for a new company (FE-10, company-kit.md §5.2):
   * imports the kit's package and accepts its entries, creates cities and service lines. Never
   * activates: `staff-company-kit-second` is the second person.
   */
  'staff-company-kit': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000000CMPNYKT',
    sessionId: 'ses_company_kit',
    roles: ['admin'],
    permissions: [
      'customise:read',
      'customise:manage',
      'config:read',
      'config:manage',
      'network:manage',
      'cities:read',
      'cities:manage',
      'catalogue:read',
      'catalogue:manage',
    ],
  },
  /** The second person for a kit's import: activates what `staff-company-kit` accepted. */
  'staff-company-kit-second': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000CMPNYKT2',
    sessionId: 'ses_company_kit2',
    roles: ['admin'],
    permissions: [
      'customise:read',
      'customise:manage',
      'config:read',
      'config:manage',
      'config:activate',
      'network:manage',
    ],
  },
  /**
   * An admin who rolls configuration back (adaptability.md §10.3): Customise and the register's
   * values drafted; and a second admin who activates what takes two.
   */
  'staff-versions': {
    kind: 'staff',
    userId: 'usr_01M4T000000000000000VERSNS',
    sessionId: 'ses_versions',
    roles: ['admin'],
    permissions: [
      'customise:read',
      'customise:manage',
      'config:read',
      'config:manage',
      'config:activate',
    ],
  },
  'staff-versions-second': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000000VERSNS2',
    sessionId: 'ses_versions2',
    roles: ['admin'],
    permissions: ['customise:read', 'config:read', 'config:manage', 'config:activate'],
  },
  /**
   * Admins who import the shipped defaults (TF-10, config-packages/default-choices.json): its settings
   * are drafted under config:manage and projects:plans:configure; the second person activates.
   */
  'staff-choices': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000PKGTF10A',
    sessionId: 'ses_choices',
    roles: ['admin'],
    permissions: [
      'customise:read',
      'customise:manage',
      'config:read',
      'config:manage',
      'config:activate',
      'projects:plans:configure',
      // TC-06: the service lines' licence requirements are Network's (network:manage).
      'network:manage',
    ],
  },
  'staff-choices-second': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000PKGTF10B',
    sessionId: 'ses_choices2',
    roles: ['admin'],
    permissions: [
      'customise:read',
      'customise:manage',
      'config:read',
      'config:manage',
      'config:activate',
      'projects:plans:configure',
      // TC-06: the service lines' licence requirements are Network's (network:manage).
      'network:manage',
    ],
  },
  /** Admins who manage provider instances, and their second person (adaptability.md §8). */
  'staff-providers': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000PROVIDER',
    sessionId: 'ses_providers',
    roles: ['admin'],
    permissions: ['customise:read', 'providers:manage', 'config:activate'],
  },
  'staff-providers-second': {
    kind: 'staff',
    userId: 'usr_01M4T000000000000PROVIDER2',
    sessionId: 'ses_providers2',
    roles: ['admin'],
    permissions: ['customise:read', 'providers:manage', 'config:activate'],
  },
  /** A third, so a test file's runs stay under each person's test-connection limit. */
  'staff-providers-third': {
    kind: 'staff',
    userId: 'usr_01M4T000000000000PROVIDER3',
    sessionId: 'ses_providers3',
    roles: ['admin'],
    permissions: ['customise:read', 'providers:manage', 'config:activate'],
  },
  /** Ops reading the Customise console only. */
  'staff-customise-reader': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000CUSTREADER',
    sessionId: 'ses_customise3',
    roles: ['ops'],
    permissions: ['customise:read'],
  },
  /**
   * An admin drafting and activating definitions and settings, working in Hyderabad only: what
   * applies to every city is not theirs to change (R3-11 ADAPT-3, cities.md I9).
   */
  'staff-customise-scoped': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000CUSTSCOPED',
    sessionId: 'ses_customise_scoped',
    roles: ['admin'],
    permissions: [
      'customise:read',
      'customise:manage',
      'approvals:policies:manage',
      'config:read',
      'config:activate',
    ],
    cities: ['hyderabad'],
  },
  /** A Customise reader working in Hyderabad only (cities.md C7): no dry run of every city. */
  'staff-customise-hyderabad': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000CUSTHYDRBD',
    sessionId: 'ses_customise_hyd',
    roles: ['ops'],
    permissions: ['customise:read'],
    cities: ['hyderabad'],
  },
  /**
   * Who previews drafts before a test activates them (adaptability.md §10.2, A6;
   * test/preview-helpers.ts): reads Customise, the register and pricing, changes nothing.
   */
  'staff-previewer': {
    kind: 'staff',
    userId: 'usr_01M4T000000000000PREVIEWER',
    sessionId: 'ses_previewer',
    roles: ['finance'],
    permissions: ['customise:read', 'config:read', 'pricing:read'],
  },
  /** A previewer in Hyderabad only (cities.md C7): Customise and pricing, not the register. */
  'staff-previewer-hyderabad': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000PREVIEWHYD',
    sessionId: 'ses_previewer_hyd',
    roles: ['finance'],
    permissions: ['customise:read', 'pricing:read'],
    cities: ['hyderabad'],
  },
  /** Finance as the second person (configuration.md Q3); no Commerce permission. */
  'staff-settings-second': {
    kind: 'staff',
    userId: 'usr_01M4T000000000000SETTINGS2',
    sessionId: 'ses_settings2',
    roles: ['finance'],
    permissions: ['config:read', 'config:activate', 'config:tax:manage'],
  },
  /** A second Finance member: activates another's statutory draft (configuration.md C5, Q3). */
  'staff-tax-second': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000TAXSECND',
    sessionId: 'ses_tax2',
    roles: ['finance'],
    permissions: ['config:read', 'config:activate', 'config:tax:manage'],
  },
  /** Identity asking a vendor business's seats before an invitation (pro-subscription.md P8). */
  'svc-identity': {
    kind: 'service',
    clientId: 'identity',
    permissions: ['config:internal:read', 'network:entitlements:read'],
  },
  /**
   * Payments reading settings at a document's instant (configuration.md §6), and a registered
   * party's name and address for its e-invoice (R3-18).
   */
  'svc-payments': {
    kind: 'service',
    clientId: 'svc_payments',
    permissions: ['config:internal:read', 'network:registration:read'],
  },
  /** Support with the data-requests queue (data-rights.md §4.1). */
  'staff-privacy': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000000PRIVCY',
    sessionId: 'ses_privacy',
    roles: ['support'],
    permissions: [
      'support:read',
      'support:manage',
      'privacy:requests:read',
      'privacy:requests:manage',
    ],
  },
  /** Ops reading the queue only. */
  'staff-privacy-reader': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000PRIVRDR',
    sessionId: 'ses_privacy_reader',
    roles: ['ops'],
    permissions: ['privacy:requests:read'],
  },
  /** Support with the takedown queue (intermediary-takedowns.md §4, FG-02). */
  'staff-takedowns': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000000TAKEDN',
    sessionId: 'ses_takedowns',
    roles: ['support'],
    permissions: ['support:read', 'support:manage', 'takedowns:read', 'takedowns:manage'],
  },
  /** Ops reading the takedown queue only. */
  'staff-takedowns-reader': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000TAKEDNR',
    sessionId: 'ses_takedowns_reader',
    roles: ['ops'],
    permissions: ['takedowns:read'],
  },
  /** Ops with the personal-data breach register (dpdp-loose-ends.md §4, FG-07). */
  'staff-breaches': {
    kind: 'staff',
    userId: 'usr_01M4T00000000000000BREACH',
    sessionId: 'ses_breaches',
    roles: ['ops'],
    permissions: ['privacy:breaches:read', 'privacy:breaches:manage'],
  },
  /** Support or Finance reading the register only. */
  'staff-breaches-reader': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000BREACHR',
    sessionId: 'ses_breaches_reader',
    roles: ['support'],
    permissions: ['privacy:breaches:read'],
  },
  outsider: {
    kind: 'user',
    userId: 'usr_01M4T0000000000000OUTSIDER',
    sessionId: 'ses_6',
    memberships: [],
    permissions: [],
  },
};

/**
 * Sellers' API keys behind fixed tokens (docs/design/seller-api.md §4.1); Identity's verify is
 * tested in Identity. The anchor seller's key has every scope, its read key only reads, and the
 * second seller's key is for isolation tests (K2).
 */
const keyToken = (id: string) => `${id}.${'k'.repeat(43)}`;
const ALL_SCOPES = [
  'sellerapi:offers:read',
  'sellerapi:stock:write',
  'sellerapi:prices:write',
  'sellerapi:orders:read',
  'sellerapi:orders:write',
] as const;
export const API_KEYS = {
  seller: keyToken('sak_01M4T0000000000000000KEYB1'),
  sellerReadOnly: keyToken('sak_01M4T0000000000000000KEYB2'),
  sellerTwo: keyToken('sak_01M4T0000000000000000KEYC1'),
} as const;
const API_KEY_PRINCIPALS: Record<string, ApiKeyPrincipal> = {
  [API_KEYS.seller]: {
    kind: 'apiKey',
    keyId: 'sak_01M4T0000000000000000KEYB1',
    orgId: ORG_B,
    permissions: [...ALL_SCOPES],
  },
  [API_KEYS.sellerReadOnly]: {
    kind: 'apiKey',
    keyId: 'sak_01M4T0000000000000000KEYB2',
    orgId: ORG_B,
    permissions: ['sellerapi:offers:read', 'sellerapi:orders:read'],
  },
  [API_KEYS.sellerTwo]: {
    kind: 'apiKey',
    keyId: 'sak_01M4T0000000000000000KEYC1',
    orgId: 'org_01M4T00000000000000000SEC2',
    permissions: [...ALL_SCOPES],
  },
};

/**
 * Sessions as a cache still holds them (B11): a token here introspects as this principal until
 * looked at again past the cache (`reauthenticate`), which answers its real one. Tests clear it.
 */
export const STALE_SESSIONS = new Map<string, Principal>();

export const testAuth: AuthzOptions = {
  authenticate: async (token) => STALE_SESSIONS.get(token) ?? PRINCIPALS[token] ?? null,
  reauthenticate: async (token) => PRINCIPALS[token] ?? null,
  authenticateApiKey: async (token) => API_KEY_PRINCIPALS[token] ?? null,
};

/**
 * Webhook receivers in memory (seller-api.md §5.3): every request sent, answered by `answer`
 * (200 by default); `answer` may throw a WebhookSendError for a network failure.
 */
export function fakeWebhookTransport() {
  const fake = {
    sent: [] as WebhookRequest[],
    answer: (_request: WebhookRequest): WebhookResponse => ({ statusCode: 200, snippet: 'ok' }),
    async send(request: WebhookRequest): Promise<WebhookResponse> {
      fake.sent.push(request);
      return fake.answer(request);
    },
    reset() {
      fake.sent.length = 0;
      fake.answer = () => ({ statusCode: 200, snippet: 'ok' });
    },
  };
  return fake;
}

/**
 * Payments' subscriptions for the Pro plan in memory (pro-subscription.md §6): one per key, as
 * Payments replays a key; the requests in order, and those cancelled.
 */
export function fakeBilling() {
  const unavailable = () => new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payments is down.');
  const byKey = new Map<string, BillingSubscription & { partyRef: string }>();
  const fake = {
    requests: [] as BillingRequest[],
    cancelled: [] as string[],
    down: false,
    /** The latest subscription made for a party. */
    idOf: (partyRef: string) =>
      [...byKey.values()].filter((s) => s.partyRef === partyRef).at(-1)?.id,
    async create(input: BillingRequest, key: string): Promise<BillingSubscription> {
      if (fake.down) throw unavailable();
      const known = byKey.get(key);
      if (known) return known;
      fake.requests.push(input);
      const id = newId('bsu');
      const made = {
        id,
        partyRef: input.partyRef,
        status: 'created',
        authUrl: `https://pay.mock.example/subscriptions/${id}`,
        startAt: input.startAt,
      };
      byKey.set(key, made);
      return made;
    },
    async cancel(id: string): Promise<void> {
      if (fake.down) throw unavailable();
      if (!fake.cancelled.includes(id)) fake.cancelled.push(id);
    },
    reset() {
      byKey.clear();
      fake.requests.length = 0;
      fake.cancelled.length = 0;
      fake.down = false;
    },
  } satisfies BillingGateway & Record<string, unknown>;
  return fake;
}

/** Payments' sub-merchant API in memory: one account per party, as Payments enforces. */
export function fakePayouts() {
  const accounts = new Map<string, { status: PayoutStatus; onboarding: Onboarding }>();
  const unavailable = () => new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payments is down.');
  const fake = {
    accounts,
    down: false,
    async onboard(input: Onboarding) {
      if (fake.down) throw unavailable();
      const existing = accounts.get(input.partyRef);
      if (existing && JSON.stringify(existing.onboarding) !== JSON.stringify(input)) {
        throw new AppError('SUBMERCHANT_EXISTS', 409, 'Onboarded with different details.');
      }
      const account = existing ?? { status: 'created' as const, onboarding: input };
      accounts.set(input.partyRef, account);
      return { status: account.status, bankLast4: input.bank.accountNumber.slice(-4) };
    },
    async status(partyRef: string) {
      if (fake.down) throw unavailable();
      return accounts.get(partyRef)?.status ?? null;
    },
    /** Parties Payments was told changed details (SVC-17): their accounts are paid nothing new. */
    outdated: new Set<string>(),
    async outdate(partyRef: string) {
      if (fake.down) throw unavailable();
      if (accounts.has(partyRef)) fake.outdated.add(partyRef);
    },
    /** Old accounts Payments closed at the aggregator when replacing them. */
    closed: [] as Onboarding[],
    async replace(input: Onboarding) {
      if (fake.down) throw unavailable();
      const existing = accounts.get(input.partyRef);
      const same = existing && JSON.stringify(existing.onboarding) === JSON.stringify(input);
      if (existing && !same) fake.closed.push(existing.onboarding);
      const account = same ? existing : { status: 'created' as const, onboarding: input };
      accounts.set(input.partyRef, account);
      fake.outdated.delete(input.partyRef);
      return { status: account.status, bankLast4: input.bank.accountNumber.slice(-4) };
    },
    /** The aggregator finishing KYC. */
    activate(partyRef: string) {
      const account = accounts.get(partyRef);
      if (account) accounts.set(partyRef, { ...account, status: 'activated' });
    },
  } satisfies PayoutGateway & Record<string, unknown>;
  return fake;
}

/** Payments' payee reads and links in memory (docs/design/pro-app.md §4). */
export function fakeMoney() {
  const created: PaymentLink[] = [];
  const statements = new Map<string, Statement>();
  const unavailable = () => new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payments is down.');
  const inr = (amountPaise: string) => ({ amountPaise, currency: 'INR' as const });
  const empty = (month: string): Statement => ({
    partyRef: '',
    month,
    releases: [],
    payouts: [],
    setOffs: [],
    totals: {
      gross: inr('0'),
      commission: inr('0'),
      commissionGst: inr('0'),
      tds: inr('0'),
      tcs: inr('0'),
      platformFee: inr('0'),
      // No release, so no withholding head (R3-17).
      withholdings: [],
      net: inr('0'),
      paidOut: inr('0'),
      inTransit: inr('0'),
      failed: inr('0'),
      setOff: inr('0'),
    },
  });
  /** Payees whose payout account is not active: Payments refuses their links (I6). */
  const inactive = new Set<string>();
  const fake = {
    created,
    statements,
    down: false,
    inactive,
    async statement(partyRef: string, month: string) {
      if (fake.down) throw unavailable();
      return statements.get(`${partyRef}:${month}`) ?? { ...empty(month), partyRef };
    },
    /** A seller's GST month with nothing in it; Payments' own tests fill one. */
    async gstReport(partyRef: string, month: string) {
      if (fake.down) throw unavailable();
      return {
        partyRef,
        month,
        gstins: [],
        documents: [],
        hsnSummary: [],
        tcs: [],
        commissionInvoices: [],
        totals: { taxable: inr('0'), tax: inr('0'), tcs: inr('0'), commissionGst: inr('0') },
      };
    },
    async invoices() {
      if (fake.down) throw unavailable();
      return [];
    },
    async links(partyRef: string) {
      if (fake.down) throw unavailable();
      return created.filter((l) => l.payeeRef === partyRef).reverse();
    },
    async createLink(
      partyRef: string,
      input: Parameters<MoneyGateway['createLink']>[1],
    ): Promise<PaymentLink> {
      if (fake.down) throw unavailable();
      if (inactive.has(partyRef)) {
        throw new AppError('SUBMERCHANT_NOT_ACTIVE', 409, 'Links need an active payout account.');
      }
      const link: PaymentLink = {
        id: `pl_${String(created.length + 1).padStart(26, '0')}`,
        payeeRef: partyRef,
        amount: inr(input.amountPaise),
        purposeRef: input.reference,
        description: input.description,
        status: 'created' as const,
        shortUrl: `https://pay.mock.example/${created.length + 1}`,
        expiresAt: '2026-10-20T06:00:00.000Z',
        holdId: null,
      };
      created.push(link);
      return link;
    },
  } satisfies MoneyGateway & Record<string, unknown>;
  return fake;
}

/** The aggregator paid a link: Payments marks it paid with the hold it opened. */
export function paidAtPayments(money: { created: PaymentLink[] }, linkId: string, holdId: string) {
  const link = money.created.find((l) => l.id === linkId);
  if (!link) throw new Error(`no payment link ${linkId}`);
  Object.assign(link, { status: 'paid', holdId });
}

/** Payments' id of the refund asked under this key, as the fakes number it (TD-12). */
export const fakeRefundId = (key: string) =>
  `rf_${key.replace(/-/g, '').slice(0, 26).toUpperCase()}`;

export const wireOf = (_key: string, value: unknown) =>
  typeof value === 'bigint' ? String(value) : value;

/** Payments' intents and refunds for milestones in memory, replaying by idempotency key. */
/** A payout of a released hold as a test sets it (payment-visibility.md, TD-12). */
export interface FakePayout {
  id: string;
  amountPaise: bigint;
  status: 'pending' | 'instructed' | 'settled' | 'failed';
  settledAt: Date | null;
  createdAt?: Date | null;
  instructedAt?: Date | null;
  transferRef?: string | null;
  waiting?: boolean;
}

export function fakeMilestonePayments(clock?: { now(): Date }) {
  const intents = new Map<
    string,
    {
      intentId: string;
      holdId: string;
      purpose: string;
      purposeRef: string;
      customerRef: string;
      amountPaise: bigint;
      status: 'created' | 'captured' | 'expired';
      method: 'checkout' | 'bank_transfer' | 'bank_escrow';
      /** A bank transfer's credits so far; tests set it. */
      paidPaise: bigint;
      /** A bank-escrow deposit's project and vendor (bank-escrow.md). */
      escrow?: { projectRef: string; vendorRef: string } | undefined;
      /** {Brand}'s contribution in the hold (inspection-fees.md IF5): it holds amount + this. */
      contributionPaise?: bigint | undefined;
    }
  >();
  /** Refunds by key; `contributionPaise` is {Brand}'s promotion going back (promotions.md P5). */
  const refunds = new Map<
    string,
    { holdId: string; amountPaise: bigint; reason: string; contributionPaise?: bigint }
  >();
  /** Released holds with the breakdown they were released with; Payments releases a hold once. */
  const released = new Map<string, MilestoneBreakdown>();
  /** Inspection holds earned for {Brand}, with what was sent and its key (inspection-fees.md §4). */
  const earned = new Map<string, { supply: EarnedSupply; key: string }>();
  const schedules = new Map<string, { at: Date; breakdown: MilestoneBreakdown }>();
  /** core-api's own open dispute per hold, by its reference: the newest of `disputeRefs`. */
  const disputed = new Map<string, string>();
  /**
   * Every open dispute of core-api's per hold (Payments keeps one per reference): an issue's and
   * a snag hold's can stand together (qc-snags-handover.md §5).
   */
  const disputeRefs = new Map<string, Set<string>>();
  /** The hold's open references, `disputed` being the truth when a test cleared it directly. */
  const refsOf = (holdId: string) => {
    const current = disputed.get(holdId);
    if (!current) disputeRefs.delete(holdId);
    const refs = disputeRefs.get(holdId) ?? new Set<string>();
    if (current) refs.add(current);
    disputeRefs.set(holdId, refs);
    return refs;
  };
  /** Clears one of core-api's references; the hold stays disputed while another is open. */
  const clearRef = (holdId: string, disputeRef: string) => {
    const refs = refsOf(holdId);
    if (!refs.delete(disputeRef)) return;
    disputedAt.delete(`${holdId}|${disputeRef}`);
    const rest = [...refs];
    if (rest.length > 0) disputed.set(holdId, rest.at(-1)!);
    else {
      disputeRefs.delete(holdId);
      disputed.delete(holdId);
    }
  };
  /** A dispute another party (Ops, Finance) raised at Payments: core-api cannot clear it. */
  const othersDisputes = new Map<string, string>();
  /** Each payee's gross this financial year, as Payments' tax summary reports it. */
  const gross = new Map<string, bigint>();
  const unavailable = () => new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payments is down.');
  /** As Payments answers an intent: a bank transfer's account and its credits so far. */
  const intentView = (intent: {
    intentId: string;
    holdId: string;
    status: 'created' | 'captured' | 'expired';
    amountPaise: bigint;
    method: 'checkout' | 'bank_transfer' | 'bank_escrow';
    paidPaise: bigint;
  }) => ({
    intentId: intent.intentId,
    holdId: intent.holdId,
    status: intent.status,
    // Payments' 30 minutes, never reached in these tests unless an intent is set expired.
    expiresAt: new Date('2100-01-01T00:00:00.000Z'),
    checkout:
      intent.method === 'bank_escrow'
        ? {
            kind: 'bank_escrow',
            bankName: 'Mock Escrow Bank',
            beneficiaryName: 'Brand Escrow Trustee A/c (mock)',
            accountNumber: '55544400000000001',
            ifsc: 'MESC0000001',
            reference: 'ESC0000000001',
            amountPaise: intent.amountPaise.toString(),
          }
        : intent.method === 'bank_transfer'
          ? {
              kind: 'bank_transfer',
              accountNumber: '22233300000000001',
              ifsc: 'MOCK0000001',
              beneficiaryName: 'Brand Escrow (mock)',
              upiId: 'brand.1@mock',
              amountPaise: intent.amountPaise.toString(),
            }
          : { provider: 'mock', orderRef: `order_${intent.intentId}` },
    method: intent.method,
    amountPaise: intent.amountPaise,
    paidPaise: intent.paidPaise,
  });
  /** When each refund was asked, by key, and when one a test completed was completed. */
  const refundAt = new Map<string, Date>();
  const completedAt = new Map<string, Date>();
  const at = () => clock?.now() ?? new Date('2026-10-20T00:00:00.000Z');
  const payoutsByHold = new Map<string, FakePayout[]>();
  /** When each of core-api's disputes was opened, by `<hold>|<reference>`. */
  const disputedAt = new Map<string, Date>();
  const holdOverrides = new Map<string, Partial<HoldView>>();
  const releasedInParts = new Map<string, bigint>();
  const fake = {
    /** FG-12 (money-edges.md M1): what part releases took out of each hold. */
    releasedInParts,
    intents,
    refunds,
    refundAt,
    completedAt,
    /** A released hold's payouts, by hold (payment-visibility.md, TD-12); none unless set. */
    payouts: payoutsByHold,
    /** A hold's view as a test forces it: its state, a Finance freeze's disputes, its refunds. */
    holdOverrides,
    /**
     * TD-12's tests read holds (payment-visibility.md); elsewhere the hold view answers as an
     * outage, so Commerce's sweep checks nothing against refunds these fakes never settle.
     */
    viewsOn: false,
    released,
    earned,
    schedules,
    disputed,
    disputeRefs,
    othersDisputes,
    gross,
    /** A refund's status at Payments by key, as a replay reports it (instructed unless set). */
    refundStatus: new Map<string, string>(),
    /** Runs after a refund is recorded: a test's events that race the caller's next step. */
    onRefund: undefined as ((holdId: string, amountPaise: bigint) => Promise<unknown>) | undefined,
    /** Invoices Payments issued, as its recipients' list shows them; tests add them (TP-18). */
    invoices: [] as HoldInvoice[],
    down: false,
    /** A project's files read its holds' invoices (projects.md §16, TP-18). */
    async invoicesFor(holdIds: readonly string[]): Promise<HoldInvoice[]> {
      if (fake.down) throw unavailable();
      return fake.invoices.filter((i) => holdIds.includes(i.holdId));
    },
    async createIntent(
      input: {
        customerRef: string;
        purpose: string;
        purposeRef: string;
        amountPaise: bigint;
        method?: 'checkout' | 'bank_transfer' | 'lending_partner' | 'bank_escrow' | undefined;
        escrow?: { projectRef: string; vendorRef: string } | undefined;
        /** A split intent (amc-plans.md A2): a hold per share, each its own entry by key. */
        shares?: readonly { purposeRef: string; amountPaise: bigint }[] | undefined;
        contributionPaise?: bigint | undefined;
      },
      key: string,
    ) {
      if (fake.down) throw unavailable();
      if (input.shares) {
        const total = input.shares.reduce((sum, s) => sum + s.amountPaise, 0n);
        if (total !== input.amountPaise) {
          throw new AppError('SHARES_INVALID', 422, 'The shares do not add up to the intent.');
        }
        const first = intents.get(`${key}:${input.shares[0]!.purposeRef}`);
        const n = String(intents.size + 1).padStart(24, '0');
        const intentId = first?.intentId ?? `pi_SQ${n}`;
        const holds = input.shares.map((share, i) => {
          const entry = intents.get(`${key}:${share.purposeRef}`) ?? {
            intentId,
            holdId: `hold_Q${String(intents.size + i + 1).padStart(25, '0')}`,
            status: 'created' as const,
            customerRef: input.customerRef,
            purpose: input.purpose,
            purposeRef: share.purposeRef,
            amountPaise: share.amountPaise,
            method: 'checkout' as const,
            paidPaise: 0n,
          };
          if (entry.amountPaise !== share.amountPaise) {
            throw new AppError(
              'IDEMPOTENCY_MISMATCH',
              409,
              'This key was used for another request.',
            );
          }
          return entry;
        });
        holds.forEach((entry) => intents.set(`${key}:${entry.purposeRef}`, entry));
        return {
          ...intentView({ ...holds[0]!, amountPaise: input.amountPaise }),
          holds: holds.map((h) => ({ holdId: h.holdId, purposeRef: h.purposeRef })),
        };
      }
      const known = intents.get(key);
      // A lender pays a bank transfer's account (financing.md §4): Payments sees a transfer.
      // Under bank escrow every payment is a deposit into the escrow account (bank-escrow.md).
      const method = input.escrow
        ? 'bank_escrow'
        : input.method === 'lending_partner'
          ? 'bank_transfer'
          : (input.method ?? 'checkout');
      // Payments refuses a key reused for a different request.
      const contributionPaise = input.contributionPaise ?? 0n;
      if (
        known &&
        (known.amountPaise !== input.amountPaise ||
          known.method !== method ||
          (known.contributionPaise ?? 0n) !== contributionPaise)
      ) {
        throw new AppError('IDEMPOTENCY_MISMATCH', 409, 'This key was used for another request.');
      }
      const n = String(intents.size + 1).padStart(26, '0');
      const intent = known ?? {
        intentId: `pi_${n}`,
        holdId: `hold_${n}`,
        status: 'created' as const,
        customerRef: input.customerRef,
        purpose: input.purpose,
        purposeRef: input.purposeRef,
        amountPaise: input.amountPaise,
        method,
        paidPaise: 0n,
        ...(input.escrow ? { escrow: input.escrow } : {}),
        ...(contributionPaise > 0n ? { contributionPaise } : {}),
      };
      intents.set(key, intent);
      return {
        ...intentView(intent),
        holds: [{ holdId: intent.holdId, purposeRef: input.purposeRef }],
      };
    },
    /** Payments gives the intent up: unpaid, it expires; paid, it refuses. */
    async cancelIntent(intentId: string) {
      if (fake.down) throw unavailable();
      const found = [...intents.values()].find((i) => i.intentId === intentId);
      if (!found) throw new AppError('NOT_FOUND', 404, 'Payment intent not found.');
      if (found.status === 'captured') {
        throw new AppError('INTENT_PAID', 409, 'This payment has just been made.');
      }
      found.status = 'expired';
    },
    async intent(intentId: string) {
      if (fake.down) throw unavailable();
      const found = [...intents.values()].find((i) => i.intentId === intentId);
      if (!found) throw new AppError('NOT_FOUND', 404, 'Payment intent not found.');
      return {
        ...intentView(found),
        holds: [{ holdId: found.holdId, purposeRef: found.purposeRef }],
      };
    },
    async refund(
      holdId: string,
      amountPaise: bigint,
      reason: string,
      key: string,
      disputeRef?: string,
      contributionPaise?: bigint,
    ): Promise<{ status: string }> {
      if (fake.down) throw unavailable();
      const prior = refunds.get(key);
      if (prior) {
        // Payments hashes the request with its key: another reason or amount is refused.
        if (
          prior.reason !== reason ||
          prior.amountPaise !== amountPaise ||
          (prior.contributionPaise ?? 0n) !== (contributionPaise ?? 0n) ||
          prior.holdId !== holdId
        ) {
          throw new AppError('IDEMPOTENCY_MISMATCH', 409, 'This key was used for another request.');
        }
        return { status: fake.refundStatus.get(key) ?? 'instructed' };
      }
      if (disputeRef) {
        // Payments clears only the caller's own dispute; anyone else's freeze refuses it.
        if (othersDisputes.has(holdId)) {
          throw new AppError(
            'HOLD_DISPUTED',
            409,
            'This hold is disputed; only Finance can refund it.',
          );
        }
        clearRef(holdId, disputeRef);
      }
      refunds.set(key, {
        holdId,
        amountPaise,
        reason,
        ...(contributionPaise ? { contributionPaise } : {}),
      });
      refundAt.set(key, at());
      await fake.onRefund?.(holdId, amountPaise);
      return { status: fake.refundStatus.get(key) ?? 'instructed' };
    },
    async heldPaise(holdId: string) {
      if (fake.down) throw unavailable();
      const intent = [...intents.values()].find((i) => i.holdId === holdId);
      const refunded = [...refunds.values()]
        .filter((r) => r.holdId === holdId)
        .reduce((sum, r) => sum + r.amountPaise + (r.contributionPaise ?? 0n), 0n);
      // FG-12 (money-edges.md M1): less what part releases took.
      return (
        (intent?.amountPaise ?? 0n) +
        (intent?.contributionPaise ?? 0n) -
        refunded -
        (releasedInParts.get(holdId) ?? 0n)
      );
    },
    async release(holdId: string, breakdown: MilestoneBreakdown) {
      if (fake.down) throw unavailable();
      if (disputed.has(holdId) || othersDisputes.has(holdId)) {
        throw new AppError('HOLD_DISPUTED', 409, 'This hold is disputed and cannot be released.');
      }
      const done = released.get(holdId);
      // Released once; the same breakdown replays, another is refused.
      if (done && JSON.stringify(done, wireOf) !== JSON.stringify(breakdown, wireOf)) {
        throw new AppError('ALREADY_RELEASED', 409, 'This hold was released differently.');
      }
      released.set(holdId, breakdown);
    },
    /** Earned once: the same key and parts replay; Payments checks them against the hold. */
    async earn(holdId: string, supply: EarnedSupply, key: string) {
      if (fake.down) throw unavailable();
      const done = earned.get(holdId);
      if (done) {
        if (
          done.key !== key ||
          JSON.stringify(done.supply, wireOf) !== JSON.stringify(supply, wireOf)
        ) {
          throw new AppError('IDEMPOTENCY_MISMATCH', 409, 'This key was used for another request.');
        }
        return;
      }
      const intent = [...intents.values()].find((i) => i.holdId === holdId);
      if (!intent || intent.purpose !== 'inspection') {
        throw new AppError('HOLD_PURPOSE_INVALID', 409, 'Only an inspection hold is earned.');
      }
      const refunded = [...refunds.values()]
        .filter((r) => r.holdId === holdId)
        .reduce((sum, r) => sum + r.amountPaise, 0n);
      if (supply.taxablePaise + supply.gstPaise !== intent.amountPaise - refunded) {
        throw new AppError('EARN_AMOUNT_MISMATCH', 422, 'The parts do not add up to the hold.');
      }
      earned.set(holdId, { supply, key });
    },
    async scheduleAutoRelease(holdId: string, at: Date, breakdown: MilestoneBreakdown) {
      if (fake.down) throw unavailable();
      schedules.set(holdId, { at, breakdown });
    },
    async dispute(holdId: string, disputeRef: string) {
      if (fake.down) throw unavailable();
      if (released.has(holdId)) {
        throw new AppError('HOLD_INVALID_TRANSITION', 409, 'A released hold cannot be disputed.');
      }
      refsOf(holdId).add(disputeRef);
      disputed.set(holdId, disputeRef);
      if (!disputedAt.has(`${holdId}|${disputeRef}`))
        disputedAt.set(`${holdId}|${disputeRef}`, at());
    },
    /** Payments clears only the caller's own dispute with that reference (R1-52). */
    async clearDispute(holdId: string, disputeRef: string) {
      if (fake.down) throw unavailable();
      if (!disputeRef) throw new AppError('VALIDATION_FAILED', 400, 'disputeRef is required.');
      clearRef(holdId, disputeRef);
    },
    async grossThisYear(partyRef: string) {
      if (fake.down) throw unavailable();
      return gross.get(partyRef) ?? 0n;
    },
    /** As Payments stores it: the breakdown in paise strings; payouts are Payments' own tests'. */
    async releasedWith(holdId: string) {
      if (fake.down) throw unavailable();
      const done = released.get(holdId);
      if (!done) return null;
      const parsed = JSON.parse(JSON.stringify(done, wireOf)) as Record<string, unknown>;
      // Payments keeps the lists (the heads, levies and setting rows) as JSON text.
      const breakdown = Object.fromEntries(
        Object.entries(parsed).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]),
      );
      return {
        breakdown,
        releasedAt: new Date('2026-10-20T00:00:00.000Z'),
        payouts: payoutsByHold.get(holdId) ?? [],
      };
    },
    /**
     * The hold with its disputes and refunds (payment-visibility.md, TD-12), as `holdState` works
     * it out: a refund's state is `refundStatus` by its key (instructed unless set), asked when it
     * was recorded; core-api's open dispute references and another party's freeze; a test's
     * overrides last.
     */
    async holdView(holdId: string): Promise<HoldView> {
      if (fake.down || !fake.viewsOn) throw unavailable();
      const state = await fake.holdState(holdId);
      const intent = [...intents.values()].find((i) => i.holdId === holdId)!;
      const mine = [...refunds.entries()].filter(([, r]) => r.holdId === holdId);
      // A refund the checkout's fake recorded is dated when first seen here.
      for (const [key] of mine) if (!refundAt.has(key)) refundAt.set(key, at());
      const statusOf = (key: string) => fake.refundStatus.get(key) ?? 'instructed';
      const disputes = [
        ...[...(disputeRefs.get(holdId) ?? new Set<string>())].map((ref) => ({
          ref,
          openedAt: disputedAt.get(`${holdId}|${ref}`) ?? at(),
        })),
        ...(disputed.has(holdId) && !disputeRefs.get(holdId)?.has(disputed.get(holdId)!)
          ? [
              {
                ref: disputed.get(holdId)!,
                openedAt: disputedAt.get(`${holdId}|${disputed.get(holdId)!}`) ?? at(),
              },
            ]
          : []),
        ...(othersDisputes.has(holdId)
          ? [{ ref: othersDisputes.get(holdId)!, openedAt: at() }]
          : []),
      ];
      const view: HoldView = {
        id: holdId,
        status: state.status,
        amountPaise: state.amountPaise,
        heldAt: intent.status === 'captured' ? at() : null,
        releasedAt: released.has(holdId) ? new Date('2026-10-20T00:00:00.000Z') : null,
        disputes,
        refunds: mine.map(([key, r]) => ({
          id: fakeRefundId(key),
          kind: 'hold' as const,
          amountPaise: r.amountPaise,
          contributionPaise: r.contributionPaise ?? 0n,
          status: statusOf(key),
          failureCode: statusOf(key) === 'failed' ? 'BANK_DECLINED' : null,
          createdAt: refundAt.get(key) ?? at(),
          completedAt:
            statusOf(key) === 'completed'
              ? (completedAt.get(key) ?? refundAt.get(key) ?? at())
              : null,
        })),
      };
      return { ...view, ...(holdOverrides.get(holdId) ?? {}) };
    },
    /**
     * The hold as Payments' ledger has it (milestones.md §3b): released once released; refunds
     * count when asked for, and as completed once a test sets their status `completed`. An unpaid
     * intent's hold counts as held here (tests deliver `payments.hold.held.v1` themselves).
     */
    async holdState(holdId: string) {
      if (fake.down) throw unavailable();
      const intent = [...intents.values()].find((i) => i.holdId === holdId);
      if (!intent) throw new AppError('NOT_FOUND', 404, 'Hold not found.');
      const mine = [...refunds.entries()].filter(([, r]) => r.holdId === holdId);
      const total = (list: typeof mine) =>
        list.reduce((sum, [, r]) => sum + r.amountPaise + (r.contributionPaise ?? 0n), 0n);
      const refundedPaise = total(mine);
      const refundsCompletedPaise = total(
        mine.filter(([key]) => fake.refundStatus.get(key) === 'completed'),
      );
      const amountPaise = intent.amountPaise + (intent.contributionPaise ?? 0n);
      const status = released.has(holdId)
        ? ('released' as const)
        : intent.status === 'expired'
          ? ('void' as const)
          : refundedPaise >= amountPaise
            ? refundsCompletedPaise >= amountPaise
              ? ('refunded' as const)
              : ('refunding' as const)
            : ('held' as const);
      const contributionReturnedPaise = mine.reduce(
        (sum, [, r]) => sum + (r.contributionPaise ?? 0n),
        0n,
      );
      return {
        status,
        amountPaise,
        refundedPaise,
        refundsCompletedPaise,
        contributionPaise: intent.contributionPaise ?? 0n,
        contributionReturnedPaise,
      };
    },
  } satisfies MilestonePayments & Record<string, unknown>;
  return fake;
}

/**
 * Payments' customer statements in memory (TF-UI-11): a test sets each customer's; anyone else's is
 * empty. Rows are returned as set, so a test can hand back a stray row core-api must drop.
 */
export function fakeCustomerLedger() {
  const fake = {
    ledgers: new Map<string, CustomerLedger>(),
    down: false,
    async statement(customerRef: string): Promise<CustomerLedger> {
      if (fake.down) throw ledgerUnavailable();
      return (
        fake.ledgers.get(customerRef) ?? {
          heldPaise: 0n,
          refundingPaise: 0n,
          holds: [],
          refunds: [],
          truncated: false,
        }
      );
    },
  };
  return fake;
}

export interface Harness {
  app: Awaited<ReturnType<typeof buildApp>>;
  /** What the app was built with, for building jobs' modules in tests (`coreModules`). */
  deps: CoreApiDeps;
  service: ServiceDb;
  clock: FakeClock;
  mediaStore: ReturnType<typeof memoryMediaStore>;
  verification: ReturnType<typeof mockVerificationProvider>;
  /** GSTIN lookups and e-way bills (gst-services.md). */
  gst: ReturnType<typeof mockGstServices>;
  payouts: ReturnType<typeof fakePayouts>;
  money: ReturnType<typeof fakeMoney>;
  milestonePayments: ReturnType<typeof fakeMilestonePayments>;
  /** Payments' subscriptions for the Pro plan (pro-subscription.md §6). */
  billing: ReturnType<typeof fakeBilling>;
  /** Payments' customer statements (TF-UI-11). */
  customerLedger: ReturnType<typeof fakeCustomerLedger>;
  /** The mock lending partner (docs/design/financing.md §6), on the harness's clock. */
  lender: ReturnType<typeof mockLendingPartner>;
  /** The mock invoice discounting lender (lender-financing.md §6, TX-05), on the harness's clock. */
  invoiceLender: ReturnType<typeof mockInvoiceFinancePartner>;
  video: ReturnType<typeof mockVideoMeetings>;
  /** Comms threads the fake lookup knows (docs/design/crm.md §4). */
  /** Identity's addresses, by id, with their owner. */
  addresses: Map<string, OwnAddress & { ownerId: string }>;
  /**
   * Identity's facts about users and organisations (growth.md G1), by ref; one not set was made
   * just now, so it counts as new.
   */
  subjects: Map<string, { createdAt: Date; orgKind: string | null; memberIds?: string[] }>;
  /** Identity's active members and roles by organisation (pro-team.md T5). */
  team: Map<string, { userId: string; role: string; displayName?: string | null }[]>;
  /** Identity's primary verified contacts by user id (client-boards.md C4); `down` answers 503. */
  contacts: { known: Map<string, { phone: string | null; email: string | null }>; down: boolean };
  /** Identity's staff by user id (projects.md §11): who may own a project; `down` answers 503. */
  staffDirectory: {
    known: Map<
      string,
      { displayName: string; active: boolean; permissions: string[]; cities: string[] | null }
    >;
    down: boolean;
  };
  conversations: Map<
    string,
    {
      channel: 'sms' | 'whatsapp';
      phone: string;
      latestInbound: { id: string; body: string } | null;
    }
  >;
  /** Comms' project-thread messages a takedown withholds (FG-02); `down` answers 503. */
  takedownMessages: ReturnType<typeof fakeTakedownMessages>;
  /** Breaches reported for the alarm metric. */
  breaches: string[];
  /** The CRM dependencies the app was built with, for jobs and event handlers in tests. */
  crm: CoreApiDeps['crm'];
  leadAds: ReturnType<typeof mockLeadAds>;
  calls: ReturnType<typeof mockCallTracking>;
  /** The AI gateway's mock provider (docs/design/ai-gateway.md §6). */
  ai: MockAiProvider;
  /** Speech to text's mock (docs/design/ai-quote-drafts.md §6). */
  transcription: MockTranscription;
  /** Sellers' webhook receivers (seller-api.md §5.3). */
  webhooks: ReturnType<typeof fakeWebhookTransport>;
  /**
   * Data rights (data-rights.md §6): when each session last confirmed a step-up code with
   * Identity, and Identity, Payments and Comms as in-memory parts.
   */
  dataRights: {
    stepUps: Map<string, Date>;
    services: ReturnType<typeof fakeServiceParts>;
    /** Each person's account consent with Identity (dpdp-loose-ends.md A3), and Identity down. */
    consents: { known: Map<string, { id: string; noticeVersion: string }>; down: boolean };
  };
  client(token?: string): ReturnType<typeof createCoreApiClient>;
  reset(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Comms' project-thread messages for takedowns (intermediary-takedowns.md §5): a message known here
 * is withheld once, its original returned; a second call withholds nothing; others are not found.
 */
function fakeTakedownMessages() {
  const messages = new Map<
    string,
    {
      conversationId: string;
      authorKind: string;
      authorRef: string | null;
      body: string;
      createdAt: string;
      withheld: boolean;
    }
  >();
  return {
    messages,
    down: false,
    async withhold(messageId: string) {
      if (this.down) throw new Error('comms down');
      const found = messages.get(messageId);
      if (!found) return { found: false as const };
      if (found.withheld) return { found: true as const, withheld: false, original: null };
      messages.set(messageId, { ...found, withheld: true });
      const { withheld: _w, ...original } = found;
      return { found: true as const, withheld: true, original };
    },
  };
}

/** What a product's part of the harness is given (harness-<product>.ts). */
export interface HarnessKit {
  clock: FakeClock;
  db: ServiceDb['db'];
  money: ReturnType<typeof fakeMoney>;
  milestonePayments: ReturnType<typeof fakeMilestonePayments>;
  staffDirectory: Harness['staffDirectory'];
  start: Date;
}

/** A product's fakes, deps and reset: absent where the product is cut (FE-06), as its tests are. */
export interface HarnessPart {
  fields: object;
  deps: Partial<CoreApiDeps>;
  reset(): Promise<void>;
}

/** A product's part, found by name like the product's builder (src/editions/load.ts). */
async function harnessPart(name: string, kit: HarnessKit): Promise<HarnessPart | undefined> {
  let loaded: { harnessPart(kit: HarnessKit): HarnessPart };
  try {
    loaded = (await import(`./harness-${name}.ts`)) as typeof loaded;
  } catch (cause) {
    // Absent only where the product was cut; a part that fails to load fails the run.
    if (!isMissingFile(cause, `harness-${name}`)) throw cause;
    return undefined;
  }
  return loaded.harnessPart(kit);
}

export async function startHarness(): Promise<Harness> {
  const postgres: TestPostgres = await startPostgres();
  const admin = new pg.Pool({ connectionString: postgres.url });
  await provisionService(admin, { service: 'core_api', password: 'pw' });
  await admin.end();
  const service = createServiceDb({
    connectionString: postgres.urlFor('core_api_rw', 'pw'),
    schema: 'core_api',
  });
  await migrateService(service.db, { schema: 'core_api', migrationsFolder: MIGRATIONS });
  // The statutory rows the migrations seed (configuration.md C6): every reset puts them back.
  const seeded = await service.db
    .select()
    .from(configValues)
    .where(eq(configValues.createdBy, 'system'));

  const clock = fakeClock(START);
  const mediaStore = memoryMediaStore();
  const verification = mockVerificationProvider();
  const payouts = fakePayouts();
  const money = fakeMoney();
  const milestonePayments = fakeMilestonePayments(clock);
  const billing = fakeBilling();
  const customerLedger = fakeCustomerLedger();
  const lender = mockLendingPartner('lending-webhook-secret-0000000', {
    now: () => clock.now(),
    instalment: instalmentPaise,
  });
  const invoiceLender = mockInvoiceFinancePartner('invoice-webhook-secret-000000000', {
    now: () => clock.now(),
  });
  const video = mockVideoMeetings('https://brand.example');
  const conversations: Harness['conversations'] = new Map();
  const takedownMessages = fakeTakedownMessages();
  const addresses: Harness['addresses'] = new Map();
  const subjects: Harness['subjects'] = new Map();
  const team: Harness['team'] = new Map();
  const contacts: Harness['contacts'] = { known: new Map(), down: false };
  const staffDirectory: Harness['staffDirectory'] = { known: new Map(), down: false };
  const breaches: string[] = [];
  const leadAds = mockLeadAds('lead-ads-webhook-secret-0000');
  const calls = mockCallTracking('calls-webhook-secret-00000000');
  const ai = mockAiProvider();
  const transcription = mockTranscription();
  const webhooks = fakeWebhookTransport();
  const stepUps = new Map<string, Date>();
  const consentsOf: Harness['dataRights']['consents'] = { known: new Map(), down: false };
  const services = fakeServiceParts();
  const gst = mockGstServices(clock);
  // Each product's fakes and seeds, where the product is part of this build (editions.md §4.2).
  const kit: HarnessKit = {
    clock,
    db: service.db,
    money,
    milestonePayments,
    staffDirectory,
    start: START,
  };
  const products = [await harnessPart('materials', kit), await harnessPart('projects', kit)].filter(
    (part): part is HarnessPart => part !== undefined,
  );
  const settings = createCoreSettings({ db: service.db, clock });
  await settings.start();
  const customise = createCoreCustomise({ db: service.db, clock, settings });
  await customise.start();
  const deps: CoreApiDeps = {
    db: service.db,
    clock,
    settings,
    customise,
    auth: testAuth,
    mediaStore,
    verification,
    gst,
    payouts,
    money,
    milestonePayments,
    billing,
    customerLedger,
    lender,
    invoiceLender,
    // The lending files apply many times a minute as one owner; working-capital.test.ts builds
    // its own app without this to check the real limit (PAY-4).
    lenderCallsPerMinute: 1_000,
    // supply-chain.test.ts authorises partners many times a minute as one brand owner; its NET-3
    // test builds its own app without this to check the real limit.
    supplyWritesPerMinute: 1_000,
    // Marketplace files check out many times an hour as one buyer; commerce-marketplace.test.ts
    // builds its own app without this to check the real limit (R1-62 SHOP-4).
    checkoutsPerHour: 1_000,
    // Tests preview their drafts before activating them (preview-helpers.ts, A6), many a minute as
    // one previewer; previews.test.ts builds its own app without this to check the real limit.
    previewsPerMinute: 1_000,
    video,
    addresses: async (customerId, ids) =>
      ids.flatMap((id) => {
        const found = addresses.get(id);
        if (!found || found.ownerId !== customerId) return [];
        const { ownerId: _owner, ...address } = found;
        return [address];
      }),
    // A business's own addresses (purchasing.md P6): the same book, owned by the organisation.
    orgAddresses: async (orgId, ids) =>
      ids.flatMap((id) => {
        const found = addresses.get(id);
        if (!found || found.ownerId !== orgId) return [];
        const { ownerId: _owner, ...address } = found;
        return [address];
      }),
    takedownMessages,
    contactsOf: async (userId) => {
      if (contacts.down) throw new AppError('IDENTITY_UNAVAILABLE', 503, 'Identity is down.');
      return contacts.known.get(userId) ?? { phone: null, email: null };
    },
    crm: {
      dataKey: Buffer.alloc(32, 5).toString('base64'),
      hmacKey: Buffer.alloc(32, 6).toString('base64'),
      conversations: {
        async get(id) {
          const thread = conversations.get(id);
          if (!thread) throw new Error(`no conversation ${id}`);
          return thread;
        },
      },
      onBreach: (lead) => breaches.push(lead.id),
      leadAds,
      calls,
    },
    logger: process.env.TEST_LOGS ? createLogger({ service: 'core-api', level: 'error' }) : false,
    ai: { provider: ai, extraPrompts: AI_TEST_PROMPTS },
    transcription,
    // Jitter fixed at its middle, so a schedule's delays are exact (seller-api.md §5.3).
    // The per-key limit is tested on an app of its own (sellerapi.test.ts).
    webhooks: {
      transport: (request) => webhooks.send(request),
      random: () => 0.5,
      requestsPerMinute: 100_000,
      requestsPerMinutePerAddress: 100_000,
    },
    dataRights: {
      stepUp: async (_userId, sessionId) => stepUps.get(sessionId) ?? null,
      consentOf: async (userId) => {
        if (consentsOf.down) throw new Error('identity is down');
        return consentsOf.known.get(userId) ?? null;
      },
      services: services.all,
    },
    teamMembers: async (orgId) => team.get(orgId) ?? [],
    subjects: async (refs) =>
      new Map(
        refs.map((ref) => [
          ref,
          subjects.get(ref) ?? {
            createdAt: clock.now(),
            orgKind: ref.startsWith('org_') ? 'trade_buyer' : null,
          },
        ]),
      ),
    ...Object.assign({}, ...products.map((part) => part.deps)),
  };
  const app = await buildApp(deps);
  const harness = {
    ...Object.assign({}, ...products.map((part) => part.fields)),
    app,
    deps,
    service,
    clock,
    mediaStore,
    verification,
    gst,
    payouts,
    money,
    milestonePayments,
    billing,
    customerLedger,
    lender,
    invoiceLender,
    video,
    addresses,
    subjects,
    team,
    contacts,
    staffDirectory,
    conversations,
    takedownMessages,
    breaches,
    crm: deps.crm,
    leadAds,
    calls,
    ai,
    transcription,
    webhooks,
    dataRights: { stepUps, services, consents: consentsOf },
    client: (token?: string) =>
      createCoreApiClient({
        baseUrl: 'http://core-api.test',
        fetch: injectFetch(app),
        getToken: () => token,
      }),
    async reset() {
      clock.set(START);
      mediaStore.objects.clear();
      verification.down = false;
      gst.down = false;
      gst.bills.clear();
      gst.calls = 0;
      payouts.accounts.clear();
      payouts.outdated.clear();
      payouts.closed.length = 0;
      payouts.down = false;
      money.created.length = 0;
      money.statements.clear();
      money.down = false;
      money.inactive.clear();
      milestonePayments.intents.clear();
      milestonePayments.refunds.clear();
      milestonePayments.refundAt.clear();
      milestonePayments.completedAt.clear();
      milestonePayments.payouts.clear();
      milestonePayments.holdOverrides.clear();
      milestonePayments.viewsOn = false;
      milestonePayments.refundStatus.clear();
      milestonePayments.onRefund = undefined;
      milestonePayments.released.clear();
      milestonePayments.earned.clear();
      milestonePayments.schedules.clear();
      milestonePayments.disputed.clear();
      milestonePayments.othersDisputes.clear();
      milestonePayments.releasedInParts.clear();
      milestonePayments.gross.clear();
      milestonePayments.down = false;
      milestonePayments.invoices = [];
      billing.reset();
      customerLedger.ledgers.clear();
      customerLedger.down = false;
      video.reset();
      await service.db.execute(
        sql`truncate logistics_tracking_events, logistics_shipments, logistics_holidays, logistics_parcel_defaults cascade`,
      );
      // Design and architecture (TX-01): nothing it keeps names a table truncated below.
      await service.db.execute(
        sql`truncate design_review_notes, design_reviewers, design_handoffs, design_quantity_sets, design_fee_milestones, design_versions, design_deliverables, design_briefs, design_engagements, design_portfolio_items, design_profiles cascade`,
      );
      conversations.clear();
      takedownMessages.messages.clear();
      takedownMessages.down = false;
      // Takedown orders (FG-02): nothing else names their tables.
      await service.db.execute(sql`truncate takedown_targets, takedown_orders`);
      addresses.clear();
      breaches.length = 0;
      ai.reset();
      transcription.reset();
      webhooks.reset();
      stepUps.clear();
      consentsOf.known.clear();
      consentsOf.down = false;
      services.reset();
      await service.db.execute(
        sql`truncate ads_clicks, ads_campaign_days, ads_bids, ads_campaigns, ads_statements`,
      );
      await service.db.execute(sql`truncate ai_calls, ai_quota_usage, ai_purpose_settings`);
      // Listing checks' flags go; the jargon dictionary is back to its seed (migration 0116).
      await service.db.execute(sql`truncate listing_flags, listing_jargon`);
      // The R1 trades are the migration's seed (0067) and stay, with their R1 reading.
      await service.db.execute(sql`delete from network_trades where created_by <> 'system'`);
      for (const [i, [code, seed]] of Object.entries(R1_TRADES).entries()) {
        await service.db.execute(
          sql`update network_trades set name = ${seed.name}, description = null, status = 'active', position = ${(i + 1) * 10}, house_keeping = ${seed.houseKeeping}, classified_note = 'Compliance note §5.3, as R1 read CGST s.9(5).' where code = ${code}`,
        );
      }
      await service.db.execute(
        sql`truncate network_pro_charges, network_pro_subscriptions cascade`,
      );
      await service.db.execute(
        sql`truncate growth_cert_badges, growth_cert_checks, growth_cert_attempts, growth_cert_course_versions, growth_cert_courses cascade`,
      );
      await service.db.execute(
        sql`truncate growth_referrals, growth_referral_codes, growth_points, growth_point_accounts, growth_settings, growth_style_images, growth_style_profiles, growth_fbt_pairs, growth_fbt_runs, growth_supplier_attributions, growth_supplier_invites`,
      );
      // The styles and rooms are the migration's seed (0089) and stay, as seeded.
      await service.db.execute(sql`delete from growth_style_terms where created_by <> 'system'`);
      for (const [kind, list] of [
        ['style', DEFAULT_STYLES],
        ['room', DEFAULT_ROOMS],
      ] as const) {
        for (const [i, term] of list.entries()) {
          await service.db.execute(
            sql`update growth_style_terms set label = ${term.label}, status = 'active', position = ${(i + 1) * 10} where kind = ${kind} and code = ${term.code}`,
          );
        }
      }
      // The city registry back to its seed (migration 0122): Bengaluru, live.
      await service.db.execute(sql`delete from city_registry where slug <> 'bengaluru'`);
      await service.db.execute(
        sql`update city_registry set name = 'Bengaluru', state_code = '29', status = 'live', pincode_prefixes = '{560,561,562}', aliases = '{Bangalore}', version = 1 where slug = 'bengaluru'`,
      );
      // Settings back to their shipped defaults and seeded rows (configuration.md C6); provider
      // tests name their definition items (R3-32).
      await service.db.execute(
        sql`truncate config_values, config_revision, config_packs, config_reminders, provider_tests, config_items, config_imports, config_previews, config_versions`,
      );
      if (seeded.length > 0) await service.db.insert(configValues).values(seeded);
      // Levy rates (R3-15): append-only rows, truncated like tax_rates.
      await service.db.execute(sql`truncate tax_levy_rates`);
      await settings.reload();
      await customise.reload();
      subjects.clear();
      team.clear();
      contacts.known.clear();
      contacts.down = false;
      staffDirectory.known.clear();
      staffDirectory.down = false;
      lender.applications.clear();
      lender.received.clear();
      lender.disbursals.clear();
      lender.withdrawn.clear();
      lender.repayments.clear();
      lender.decisions.clear();
      lender.shared.length = 0;
      lender.consentWithdrawals.clear();
      invoiceLender.reset();
      // TD-27 (rate-agreements.md): a business's suppliers, agreements and call-offs.
      await service.db.execute(
        sql`truncate commerce_call_offs, commerce_rate_agreement_versions, commerce_rate_agreements, commerce_supplier_links cascade`,
      );
      for (const part of products) await part.reset();
      await service.db.execute(
        sql`truncate plant_hours, plant_costs, plant_deployments, plant_machines, costing_budget_lines, costing_budgets, costing_manual_costs, costing_estimates, commerce_gstr2b_entries, commerce_gstr2b_follow_ups, commerce_gstr2b_imports, commerce_outside_payments, commerce_outside_match_overrides, commerce_outside_receipts, commerce_outside_purchase_orders, commerce_outside_po_series, commerce_outside_suppliers, commerce_certificate_checks, commerce_material_certificates, commerce_price_alerts, commerce_price_watches, commerce_price_terms, commerce_order_debit_notes, commerce_price_ladders, commerce_supplier_credit_movements, commerce_supplier_credit_over_limits, commerce_supplier_credit_payments, commerce_supplier_credit_entries, commerce_supplier_credit_accounts, commerce_supplier_credit_suppliers, approval_steps, approval_instances, approval_delegations, enquiry_bookings, enquiries, enquiry_offerings, financing_invoice_requests, financing_consents, financing_disbursals, financing_applications, privacy_request_parts, privacy_requests, data_breach_notices, data_breach_steps, data_breaches, permit_fees, permit_files, permit_item_documents, permit_items, permit_checklists, toolkit_receipts, toolkit_links, toolkit_invoices, toolkit_quotes, toolkit_clients, toolkit_counters, toolkit_settings, sellerapi_webhook_attempts, sellerapi_webhook_deliveries, sellerapi_webhook_endpoints, sellerapi_tally_imports, sellerapi_tally_settings, pos_returns, pos_bills, pos_number_blocks, pos_series, pos_devices, pos_settings, labour_contractor_licences, labour_advance_recoveries, labour_advances, labour_wage_slips, labour_wage_days, labour_wage_lines, labour_wage_runs, labour_hires, labour_needs, labour_profiles, commerce_reorders, commerce_restock_drafts, commerce_voice_confirmations, rental_proof_media, rental_disputes, rental_records, rental_bookings, rental_blocks, rental_equipment, pricing_b2b_price_list_items, pricing_b2b_price_lists, network_brand_letters, network_brand_authorisations, network_brands, pricing_trade_volume_rules, commerce_purchase_order_acknowledgments, commerce_purchase_order_revisions, commerce_purchase_orders, commerce_purchase_order_series, commerce_budget_commitments, commerce_budget_overspends, commerce_budget_versions, commerce_budget_policies, commerce_budgets, commerce_purchase_approvals, commerce_purchase_policies, commerce_saved_purchase_revisions, commerce_saved_purchases, commerce_boq_imports, commerce_procurement_contexts, commerce_rfq_line_sources, commerce_rfq_bids, commerce_rfq_lines, commerce_rfqs, commerce_cart_installations, commerce_shared_cart_takes, commerce_shared_carts, commerce_product_signals_daily, commerce_offer_signals_daily, commerce_stockout_misses, support_ticket_entries, support_tickets, aftersales_warranties, aftersales_amc_subscriptions, aftersales_amc_prices, aftersales_amc_plans, customer_reviews, customer_ratings, platform_ratings, idempotency_keys, commerce_returns, commerce_cart_lines, commerce_cart_coupons, pricing_redemptions, pricing_promotions, commerce_checkouts, materials_order_claims, materials_orders, materials_list_items, commerce_offer_prices, commerce_stock_syncs, commerce_stock_movements, commerce_stock_reservations, commerce_price_items, commerce_locations, project_stage_entries, project_stage_documents, quick_jobs, project_inspection_fees, project_commission_overrides, project_decisions, project_milestones, project_signatures, project_contract_stamps, project_contract_terminations, project_contracts, project_quote_questions, project_quote_drafts, project_quotes, project_shortlist, project_inspections, projects, project_plan_settings, project_service_plans, catalogue_product_requests, catalogue_package_quotes, catalogue_packages, pricing_rates, pricing_rate_cards, pricing_market_rates, pricing_market_rate_settings, pricing_market_rate_runs, crm_activities, crm_leads, crm_agents, crm_snippets, scheduling_bookings, scheduling_time_off, scheduling_hours, scheduling_resources, catalogue_collections, catalogue_product_textures, catalogue_room_scenes, catalogue_work_items, catalogue_service_pages, catalogue_service_groups, catalogue_services, catalogue_variants, catalogue_products, catalogue_categories, template_versions, templates, pricing_rules, tax_rates, trade_tiers, media_objects, network_onboarding_drafts, network_seller_categories, network_invoicing_authority_revocations, network_einvoicing_declarations, network_invoicing_authorities, network_licences, network_warnings, network_portfolio_items, network_directory_enquiries, network_profiles, background_checks, network_parties, custom_field_answers, audit_log, outbox_events, consumed_events, project_owners cascade`,
      );
    },
    async close() {
      settings.stop();
      customise.stop();
      await app.close();
      await service.close();
      await postgres.stop();
    },
  };
  // Each product's part adds its own fields (harness-<product>.ts augments `Harness`).
  return harness as Harness;
}
