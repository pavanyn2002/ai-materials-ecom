// Builds the service objects once, so the HTTP app and the background jobs share them.
import type { AuthzOptions } from '@platform/authz';
import type { Clock, Edition } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { DeployEnv, SecretsPort } from '@platform/kernel/providers';
import type { Db } from '@platform/outbox';
import { createEscrowGateway } from './escrow/custody';
import { createEscrowService } from './escrow/escrow';
import { createEscrowStatements } from './escrow/statements';
import { createCaptureHandlers } from './holds/capture';
import { createHoldService } from './holds/holds';
import { createIntentService } from './holds/intents';
import { createRefundService } from './holds/refunds';
import { createTopUpService } from './holds/top-ups';
import { createManualEntryService } from './ledger/manual';
import { createEInvoiceService, type RegistrationReader } from './einvoice/service';
import type { EInvoiceProvider } from './einvoice/types';
import { kindProviders, type PaymentsProviders } from './provider-instances';
import type { EscrowBankProvider } from './providers/escrow-bank';
import type { PaymentProvider } from './providers/types';
import { createReconciliationService } from './reconciliation/reconciliation';
import { createPayoutService } from './releases/payouts';
import { createLinkService } from './holds/links';
import {
  createInvoiceService,
  requestInvoiceDocuments,
  type DocumentRenderer,
} from './invoices/invoices';
import type { DocumentTemplates } from './invoices/document';
import { createGoodsInvoices } from './invoices/goods';
import { createOwnInvoices } from './invoices/own';
import { createGstr1 } from './invoices/gstr1';
import { createTaxReports } from './invoices/reports';
import { createPayeeReadiness } from './releases/readiness';
import { createReleaseService } from './releases/releases';
import { createSetOffs } from './releases/set-offs';
import { createStatements } from './releases/statement';
import { createPayeeGst } from './invoices/payee-gst';
import { createAdInvoices } from './ads/ad-invoices';
import { createEarnService } from './holds/earn';
import { createSubMerchantService, type PaymentsKeys } from './releases/submerchants';
import { createLimits } from './limits';
import { createSettingsReader, type SettingsSource } from './settings';
import { createMockConfirmer } from './mock-confirms';
import { createWebhookService } from './webhooks';
import { createBillingService } from './billing/subscriptions';
import type { WagePayoutProvider } from './wage-payouts/provider';
import { createWagePayouts } from './wage-payouts/service';

/**
 * An unpaid checkout lapses after this unless core-api sends the end with the intent, from
 * `checkout.payment.window_minutes` (configuration.md S3), as it does.
 */
export const DEFAULT_INTENT_TTL_MS = 30 * 60_000;
/** A bank transfer's window (bank-transfers.md Q1). */
export const DEFAULT_BANK_TRANSFER_WINDOW_MS = 72 * 3_600_000;

export interface PaymentsDeps {
  db: Db;
  clock: Clock;
  /** Production: remoteAuthenticator from @platform/authz (ADR-0005). */
  auth: AuthzOptions;
  provider: PaymentProvider;
  /**
   * The escrow bank for large projects (bank-escrow.md, D11, D25); unset until a partner is
   * signed, and then milestones funded by `bank_escrow` are refused.
   */
  escrowBank?: EscrowBankProvider | undefined;
  /**
   * Workers' wage payouts (wage-payouts.md §6, FN TP-04): a provider per company in the next
   * version; the mock locally. Unset: every wage payout call answers 503.
   */
  wagePayouts?: WagePayoutProvider | undefined;
  /**
   * E-invoicing's IRP adapter (adaptability.md §4.4); unset until the owner chooses a GSP (D39),
   * and then documents that need an IRN wait, on Finance's queue, never sent without one.
   */
  einvoice?: EInvoiceProvider | undefined;
  /**
   * A registered party's name and address from Network (core-api), for an e-invoice whose
   * recipient the invoice does not name (adaptability.md §4.4.1); unset: such a document is refused.
   */
  registrations?: RegistrationReader | undefined;
  /**
   * Providers from the console (adaptability.md §8, R3-32): the instances built from core-api's
   * `provider_instance` items over the adapters above (unset: those alone, as before), and what
   * the internal test route reads secrets with.
   */
  providers?:
    | {
        instances?: PaymentsProviders | undefined;
        secrets: SecretsPort;
        env: DeployEnv;
        /** Production proper (not staging): stand-in adapters are refused. */
        production: boolean;
      }
    | undefined;
  /**
   * The edition (editions.md §4.3): the hold purposes, custody and features of a product it leaves
   * out answer FEATURE_OFF. Combined (nothing refused) when not given.
   */
  edition?: Edition | undefined;
  /** Seal payees' PANs and key the hash of onboarding requests (SVC-13). */
  keys: PaymentsKeys;
  /** How long a customer has to pay an intent; 30 minutes by default. */
  intentTtlMs?: number;
  /** Local rehearsals only (config's RECONCILE_TODAY): today may be imported and reconciled. */
  reconcileToday?: boolean | undefined;
  /** A demo on the mock aggregator (config's MOCK_AUTO_CONFIRM): it confirms what it is asked. */
  mockAutoConfirm?: boolean | undefined;
  /** How long a bank-transfer intent stays open (bank-transfers.md Q1); 72 hours by default. */
  bankTransferWindowMs?: number;
  /** Renders invoice PDFs through core-api; without it invoices are issued without PDFs. */
  documents?: DocumentRenderer;
  /**
   * core-api's document templates in force at an instant (adaptability.md §6.4, R3-30); without
   * them invoices print with the shipped template (today's frame).
   */
  templates?: DocumentTemplates | undefined;
  /**
   * core-api's settings register (`GET /internal/settings/values`): SACs, invoice series and the
   * 194-O ceiling. Unreadable means releases and invoices are refused, never guessed.
   */
  settings: SettingsSource;
  logger?: Logger | false;
}

export function createServices(deps: PaymentsDeps) {
  const { db, clock, provider } = deps;
  const instances = deps.providers?.instances;
  // The aggregator's readiness check (adaptability.md §8, D41): a second instance takes no intents
  // until every active payee has an activated linked account there.
  const readiness = createPayeeReadiness({
    db,
    clock,
    states: () => instances?.states() ?? [],
    logger: deps.logger,
  });
  // §8: new money goes to the instance taking new work; money taken stays on its instance.
  const aggregators = kindProviders('payments', provider, (p) => p.name, instances, {
    eligible: readiness.eligible,
  });
  const banks = kindProviders(
    'escrow_bank',
    deps.escrowBank,
    (p: EscrowBankProvider) => p.name,
    instances,
  );
  const escrowGateway = createEscrowGateway(deps.escrowBank, banks);
  const refundHooks: NonNullable<Parameters<typeof createRefundService>[0]['hooks']> = {};
  const refunds = createRefundService({
    db,
    clock,
    provider,
    providers: aggregators,
    escrow: escrowGateway,
    hooks: refundHooks,
    logger: deps.logger,
  });
  // FG-12 (money-edges.md M2): refunds after payout, owed back by the payee from its payouts.
  const setOffs = createSetOffs({
    db,
    clock,
    platformRefund: (holdId, input, actor, key) =>
      refunds.requestPlatform(holdId, input, actor, key),
    logger: deps.logger,
  });
  refundHooks.platformRefundFailed = (tx, refundId, actor) =>
    setOffs.cancelForRefund(tx, refundId, actor);
  const capture = createCaptureHandlers({ clock, refunds });
  const payouts = createPayoutService({
    db,
    clock,
    provider,
    providers: aggregators,
    escrow: escrowGateway,
    logger: deps.logger,
  });
  const escrow = createEscrowService({
    db,
    clock,
    provider: deps.escrowBank,
    banks,
    gateway: escrowGateway,
    refunds,
    payouts,
    logger: deps.logger,
  });
  const settings = createSettingsReader({ source: deps.settings, clock });
  // Links' life, the reconciliation's times and retention (configuration.md S3); never fail closed.
  const limits = createLimits({
    source: deps.settings,
    clock,
    onError: (err) => {
      if (deps.logger) deps.logger.warn({ err }, 'payments limits read failed; last values kept');
    },
    onUnknown: (keys) => {
      if (deps.logger && keys.length > 0) {
        deps.logger.error({ keys }, 'core-api does not know these settings');
      }
    },
  });
  const invoices = createInvoiceService({ db, clock, settings });
  const goods = createGoodsInvoices({ db, clock, settings });
  const subMerchants = createSubMerchantService({
    db,
    clock,
    provider,
    providers: aggregators,
    keys: deps.keys,
    mockAutoConfirm: deps.mockAutoConfirm,
    logger: deps.logger,
  });
  const links = createLinkService({
    db,
    clock,
    provider,
    providers: aggregators,
    capture,
    limits,
  });
  // The Pro subscription's billing (pro-subscription.md §2–§5).
  const billing = createBillingService({ db, clock, provider, settings });
  // Sellers' ad invoices and their recovery from payouts (sponsored-placement.md §6).
  const adInvoices = createAdInvoices({ db, clock, invoices });
  // Workers' wage payouts (wage-payouts.md, FN TP-04).
  const wagePayouts = createWagePayouts({
    db,
    clock,
    keys: deps.keys,
    provider: deps.wagePayouts,
  });
  const built = {
    wagePayouts,
    /** The aggregator's providers (§8): the one taking new work, each record's own, all in force. */
    aggregators,
    /** The escrow bank's providers (§8). */
    banks,
    /** The aggregator's readiness check (§8, D41); the jobs run it. */
    readiness,
    manual: createManualEntryService({ db, clock }),
    intents: createIntentService({
      db,
      clock,
      provider,
      providers: aggregators,
      intentTtlMs: deps.intentTtlMs ?? DEFAULT_INTENT_TTL_MS,
      bankTransferWindowMs: deps.bankTransferWindowMs ?? DEFAULT_BANK_TRANSFER_WINDOW_MS,
      escrow,
      edition: deps.edition,
    }),
    holds: createHoldService({ db, clock }),
    // partial-payments.md D4: a later payment into a held hold.
    topUps: createTopUpService({
      db,
      clock,
      provider,
      providers: aggregators,
      intentTtlMs: deps.intentTtlMs ?? DEFAULT_INTENT_TTL_MS,
    }),
    // An inspection's hold earned as {Brand}'s revenue, with its invoice (inspection-fees.md §4).
    earnings: createEarnService({ db, clock, invoices }),
    refunds,
    payouts,
    subMerchants,
    releases: createReleaseService({
      db,
      clock,
      providerName: provider.name,
      payouts,
      invoices,
      goods,
      links,
      settings,
      escrow: { name: escrowGateway.name, shares: escrow },
      ads: adInvoices,
      setOffs,
    }),
    setOffs,
    adInvoices,
    links,
    invoices,
    goods,
    // Vendors' own invoices for off-platform clients (toolkit.md K3, K4).
    own: createOwnInvoices({ db, clock, settings }),
    // Each state's GSTR-8 under the platform's registration there (cities.md C6).
    // The GSTIN alone matters here: a return is filed under it even while its address is missing.
    taxReports: createTaxReports(db, subMerchants, async (at, stateCode) => {
      const gstin = await settings.text('brand.legal.gstin', at, `state:${stateCode}`);
      return gstin.startsWith(stateCode) ? gstin : null;
    }),
    // FG-05 (gst-documents.md §5): the platform's own GSTR-1 input, with Tables 14 and 15.
    gstr1: createGstr1({ db, clock, settings }),
    statements: createStatements(db),
    payeeGst: createPayeeGst(db),
    // {Brand}'s B2B invoices registered at the IRP before they are sent (§4.4, R3-18).
    einvoices: createEInvoiceService({
      db,
      clock,
      provider: deps.einvoice,
      // §8: new documents go to the instance taking new work; each keeps the one it started on.
      providers: deps.providers?.instances?.set(
        'einvoice',
        deps.einvoice,
        (p: EInvoiceProvider) => p.name,
      ),
      settings,
      registrations: deps.registrations,
      logger: deps.logger,
    }),
    // Each PDF printed with the template in force at its invoice's issue (§6.4, R3-30).
    invoiceDocuments: () =>
      deps.documents
        ? requestInvoiceDocuments(
            invoices,
            deps.documents,
            deps.templates,
            (err, invoiceId, template) => {
              if (deps.logger) {
                deps.logger.error(
                  { err, invoiceId, template },
                  'document template could not print an invoice; the shipped one did',
                );
              }
            },
          )
        : Promise.resolve(0),
    reconciliation: createReconciliationService({
      db,
      clock,
      provider,
      reconcileToday: deps.reconcileToday,
      providers: aggregators,
      limits,
      billing,
      logger: deps.logger,
    }),
    billing,
    /** The limits on core-api's register, for the jobs server.ts runs (retention). */
    limits,
    /** Bank escrow's deposits, {Brand}'s shares and Finance's view (bank-escrow.md). */
    escrow,
    escrowStatements: createEscrowStatements({
      db,
      clock,
      provider: deps.escrowBank,
      banks,
      limits,
      logger: deps.logger,
    }),
    webhooks: createWebhookService({
      db,
      clock,
      provider,
      providers: aggregators,
      capture,
      refunds,
      payouts,
      subMerchants,
      links,
      billing,
      // The bank's webhooks: the environment's bank and its instances (§8).
      escrow: { provider: deps.escrowBank, banks, service: escrow },
      logger: deps.logger,
    }),
  };
  return {
    ...built,
    /** A demo's mock aggregator announcing what it was instructed to do (MOCK_AUTO_CONFIRM). */
    mockConfirms: createMockConfirmer({
      db,
      clock,
      provider,
      webhooks: built.webhooks,
      enabled: deps.mockAutoConfirm === true,
    }),
  };
}

export type PaymentServices = ReturnType<typeof createServices>;
