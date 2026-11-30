import { fileURLToPath } from 'node:url';
import type { AuthzOptions, Principal } from '@platform/authz';
import { createPaymentsClient } from '@platform/contracts/clients/payments';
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
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { buildApp, type PaymentsDeps } from '../src/app';
import { ensureChart } from '../src/ledger/chart';
import type { EscrowEvent } from '../src/providers/escrow-bank';
import { MockWagePayouts } from '../src/wage-payouts/provider';
import { MockEscrowBank } from '../src/providers/escrow-bank-mock';
import { MockEInvoiceProvider } from '../src/einvoice/mock';
import type { PartyRegistration } from '../src/einvoice/service';
import { MockProvider } from '../src/providers/mock';
import type { ProviderEvent } from '../src/providers/types';
import { createServices, type PaymentServices } from '../src/services';
import { fakeSettings, type FakeSettings } from './settings-fixtures';

const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));
const START = new Date('2026-10-13T06:00:00.000Z');

const FINANCE = [
  'ledger:balance:read',
  'ledger:entry:read',
  'ledger:entry:create',
  'finance:hold:refund_disputed',
  'finance:hold:clear_dispute',
  'finance:payout:retry',
  'finance:set_off:write_off',
  'finance:einvoice:manage',
  'finance:settlement:import',
  'finance:reconciliation:run',
  'finance:reconciliation:read',
  'finance:reconciliation:resolve',
  'payments:tax:read',
  'payments:tax:summary',
  'payments:invoice:read',
  'payments:link:create',
  'ledger:export',
  'payments:submerchant:read',
  'payments:hold:read',
  'payments:intent:read',
  'payments:customer:read',
  'payments:payee:read',
  'payments:hold:refund',
  'audit:read',
] as const;

/** Valid ULID-shaped customer ids (Crockford base32 has no I, L, O or U). */
export const CUSTOMER = 'usr_01M4T00000000000000000CVST';
export const OTHER_CUSTOMER = 'usr_01M4T00000000000000000CVS2';
export const WEBHOOK_SECRET = 'mock-webhook-secret-for-tests';
export const ESCROW_WEBHOOK_SECRET = 'mock-escrow-secret-for-tests';
export const EINVOICE_SIGNING_KEY = 'mock-irp-signing-key-for-tests';

export const PRINCIPALS: Record<string, Principal> = {
  'finance-1': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000000FIN01',
    sessionId: 'ses_1',
    roles: ['finance'],
    permissions: [...FINANCE],
  },
  'finance-2': {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000000FIN02',
    sessionId: 'ses_2',
    roles: ['finance'],
    permissions: [...FINANCE],
  },
  support: {
    kind: 'staff',
    userId: 'usr_01M4T000000000000000SUPPRT',
    sessionId: 'ses_3',
    roles: ['support'],
    permissions: ['payments:hold:read', 'payments:hold:dispute', 'payments:customer:read'],
  },
  // core-api paying a business's workers (wage-payouts.md §3).
  'svc-wages': {
    kind: 'service',
    clientId: 'svc_core_api',
    permissions: ['payments:wage_payouts:write'],
  },
  'svc-commerce': {
    kind: 'service',
    clientId: 'svc_commerce',
    permissions: [
      'payments:intent:create',
      'payments:intent:read',
      'payments:hold:read',
      'payments:hold:refund',
      'payments:hold:dispute',
      'payments:invoice:issue',
    ],
  },
  customer: {
    kind: 'user',
    userId: CUSTOMER,
    sessionId: 'ses_4',
    memberships: [],
    permissions: [],
  },
  'other-customer': {
    kind: 'user',
    userId: OTHER_CUSTOMER,
    sessionId: 'ses_5',
    memberships: [],
    permissions: [],
  },
  'svc-projects': {
    kind: 'service',
    clientId: 'svc_projects',
    permissions: [
      'ledger:entry:create',
      'ledger:balance:read',
      'payments:hold:read',
      'payments:hold:release',
      'payments:hold:schedule',
      // Raising a milestone issue freezes its hold; Projects clears only its own (R1-52).
      'payments:hold:dispute',
      // The payee's year-to-date gross for the 194-O threshold, not the returns (SVC-13).
      'payments:tax:summary',
    ],
  },
  /** A service that somehow holds Finance's report permission: the returns stay staff-only. */
  'svc-tax-reader': {
    kind: 'service',
    clientId: 'svc_tax_reader',
    permissions: ['payments:tax:read', 'payments:tax:summary'],
  },
  'svc-vendor-network': {
    kind: 'service',
    clientId: 'svc_vendor_network',
    permissions: ['payments:submerchant:create', 'payments:submerchant:read'],
  },
  /** core-api reading a vendor's money for Pro (docs/design/pro-app.md §4). */
  'svc-core-api': {
    kind: 'service',
    clientId: 'svc_core_api',
    permissions: [
      'payments:payee:read',
      'payments:invoice:read',
      'payments:link:create',
      'payments:tax:summary',
      // Vendors' own invoices for off-platform clients (toolkit.md §4).
      'payments:invoice:issue',
      // The Pro subscription's billing (pro-subscription.md §4).
      'payments:subscription:manage',
      'payments:subscription:read',
      // Tests of Payments' provider instances for the console (adaptability.md §8, R3-32).
      'providers:internal:test',
      // A customer's statement page (TF-UI-11).
      'payments:customer:read',
    ],
  },
};

/** Payments' data key and hash key in tests (PAYMENTS_DATA_KEY, PAYMENTS_HMAC_KEY). */
export const KEYS = {
  dataKey: Buffer.alloc(32, 7).toString('base64'),
  hmacKey: Buffer.alloc(32, 8).toString('base64'),
};

const testAuth: AuthzOptions = { authenticate: async (token) => PRINCIPALS[token] ?? null };

export interface Harness {
  app: Awaited<ReturnType<typeof buildApp>>;
  service: ServiceDb;
  clock: FakeClock;
  deps: PaymentsDeps;
  provider: MockProvider;
  /** The mock escrow bank (bank-escrow.md); its money moves when a test says so. */
  escrowBank: MockEscrowBank;
  /** The mock IRP (adaptability.md §4.4); refuses or fails when a test says so. */
  einvoice: MockEInvoiceProvider;
  /** Network's registrations as core-api gives them to Payments (§4.4.1), by organisation. */
  registrations: Map<string, PartyRegistration>;
  services: PaymentServices;
  /** core-api's settings register as Payments reads it (configuration.md §6). */
  settings: FakeSettings;
  /** Sends a correctly signed aggregator webhook through the public route. */
  webhook(
    event: ProviderEvent,
    options?: { eventId?: string; at?: Date },
  ): Promise<{ status: number; outcome?: string }>;
  /** Sends a correctly signed escrow bank webhook through the public route. */
  escrowWebhook(
    event: EscrowEvent | { type: string },
    options?: { eventId?: string; at?: Date },
  ): Promise<{ status: number; outcome?: string }>;
  client(token?: string): ReturnType<typeof createPaymentsClient>;
  reset(): Promise<void>;
  close(): Promise<void>;
}

export async function startHarness(): Promise<Harness> {
  const postgres: TestPostgres = await startPostgres();
  const admin = new pg.Pool({ connectionString: postgres.url });
  await provisionService(admin, { service: 'payments', password: 'pw' });
  await admin.end();
  const service = createServiceDb({
    connectionString: postgres.urlFor('payments_rw', 'pw'),
    schema: 'payments',
  });
  await migrateService(service.db, { schema: 'payments', migrationsFolder: MIGRATIONS });

  const clock = fakeClock(START);
  const provider = new MockProvider(WEBHOOK_SECRET);
  const escrowBank = new MockEscrowBank(ESCROW_WEBHOOK_SECRET);
  const einvoice = new MockEInvoiceProvider(EINVOICE_SIGNING_KEY, clock);
  const registrations = new Map<string, PartyRegistration>();
  const settings = fakeSettings();
  const deps: PaymentsDeps = {
    settings: settings.source,
    db: service.db,
    clock,
    auth: testAuth,
    provider,
    escrowBank,
    wagePayouts: new MockWagePayouts(),
    einvoice,
    registrations: async (orgId) => registrations.get(orgId) ?? null,
    keys: KEYS,
    logger: process.env.TEST_LOGS ? createLogger({ service: 'payments', level: 'error' }) : false,
  };
  await ensureChart(service.db);
  const services = createServices(deps);
  const app = await buildApp(deps, services);
  return {
    app,
    service,
    clock,
    deps,
    provider,
    escrowBank,
    einvoice,
    registrations,
    services,
    settings,
    async webhook(event, options = {}) {
      const signed = provider.webhook(event, {
        at: options.at ?? clock.now(),
        eventId: options.eventId,
      });
      const res = await app.inject({
        method: 'POST',
        url: '/v1/webhooks/mock',
        headers: signed.headers,
        payload: signed.body,
      });
      const body = res.json() as { outcome?: string };
      return { status: res.statusCode, outcome: body.outcome };
    },
    async escrowWebhook(event, options = {}) {
      const signed = escrowBank.webhook(event, {
        at: options.at ?? clock.now(),
        eventId: options.eventId,
      });
      const res = await app.inject({
        method: 'POST',
        url: `/v1/webhooks/${escrowBank.name}`,
        headers: signed.headers,
        payload: signed.body,
      });
      const body = res.json() as { outcome?: string };
      return { status: res.statusCode, outcome: body.outcome };
    },
    client: (token) =>
      createPaymentsClient({
        baseUrl: 'http://payments.test',
        fetch: injectFetch(app),
        getToken: () => token,
      }),
    async reset() {
      clock.set(START);
      settings.rows.length = 0;
      settings.scopes.length = 0;
      settings.down = false;
      settings.unknownKeys.length = 0;
      settings.missingKeys.length = 0;
      settings.onCall = undefined;
      provider.reports.clear();
      provider.clearAccounts();
      provider.escrowBalancePaise = undefined;
      provider.clearSubscriptions();
      escrowBank.clear();
      einvoice.clear();
      registrations.clear();
      await service.db.execute(
        sql`truncate set_off_recoveries, set_offs, wage_payouts, wage_beneficiaries, billing_charges, billing_subscriptions, billing_plans, manual_entries, postings, journal_entries, holds, hold_disputes, payment_intents, refunds, provider_events, reconciliation_breaks, release_breakdowns, payouts, party_fy_totals, withholding_totals, sub_merchants, provider_readiness, settlement_reports, settlement_lines, reconciliation_runs, invoice_documents, invoice_lines, einvoice_requests, invoices, invoice_series, payment_links, escrow_statement_breaks, escrow_statement_lines, escrow_statements, escrow_platform_shares, escrow_credits, escrow_deposits, escrow_accounts, audit_log, outbox_events, consumed_events cascade`,
      );
    },
    async close() {
      await app.close();
      await service.close();
      await postgres.stop();
    },
  };
}
