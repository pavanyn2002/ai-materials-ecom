// Account chart (decision D4, payments-ledger.md §2): v1, v2 adding {Brand}'s promotion
// expense (R2-03, promotions.md §5), v3 the Pro subscription's (R3-07, pro-subscription.md §2),
// v4 sellers' ad invoices (R3-05, sponsored-placement.md §6), v5 other withholding heads
// (R3-17, adaptability.md §4.3), v6 levies besides GST (R3-16, §4.2), v7 labour levies (plan
// task TC-07, §4.3.1), v8 the platform's own services (TF-13, inspection-fees.md §4) and v9 what
// payees owe back after a refund made once they were paid (FG-12, money-edges.md M2). Accounts
// are added in later versions, never renamed. Party balances come from `postings.party_ref`, not
// from per-party accounts.
import type { Db } from '@platform/outbox';
import { ledgerAccounts, type AccountType, type PartyKind } from '../db/schema';

export interface AccountDef {
  code: string;
  name: string;
  type: AccountType;
  partyKinds: PartyKind[];
}

export const CHART_VERSION = 9;

const PAYEES: PartyKind[] = ['vendor', 'seller'];

export const CHART_V1: AccountDef[] = [
  {
    code: 'funds_at_pa',
    name: 'Funds held at the payment aggregator',
    type: 'asset',
    partyKinds: [],
  },
  {
    code: 'funds_at_escrow_bank',
    name: 'Funds held at the escrow bank',
    type: 'asset',
    partyKinds: [],
  },
  { code: 'platform_bank', name: 'Platform bank account', type: 'asset', partyKinds: [] },
  { code: 'itc_receivable', name: 'Input tax credit receivable', type: 'asset', partyKinds: [] },
  {
    code: 'customer_holds',
    name: 'Customer funds held',
    type: 'liability',
    partyKinds: ['customer'],
  },
  {
    code: 'vendor_payable',
    name: 'Payable to vendors and sellers',
    type: 'liability',
    partyKinds: PAYEES,
  },
  { code: 'refunds_payable', name: 'Refunds payable', type: 'liability', partyKinds: ['customer'] },
  {
    code: 'tds_194o_payable',
    name: 'TDS under section 194-O payable',
    type: 'liability',
    partyKinds: PAYEES,
  },
  {
    code: 'gst_tcs_cgst_payable',
    name: 'GST TCS (CGST) payable',
    type: 'liability',
    partyKinds: PAYEES,
  },
  {
    code: 'gst_tcs_sgst_payable',
    name: 'GST TCS (SGST) payable',
    type: 'liability',
    partyKinds: PAYEES,
  },
  {
    code: 'gst_tcs_igst_payable',
    name: 'GST TCS (IGST) payable',
    type: 'liability',
    partyKinds: PAYEES,
  },
  {
    code: 'gst_output_9_5_payable',
    name: 'Output GST under section 9(5), payable in cash',
    type: 'liability',
    partyKinds: [],
  },
  {
    code: 'gst_output_fees_payable',
    name: 'Output GST on fees and commission',
    type: 'liability',
    partyKinds: [],
  },
  { code: 'commission_revenue', name: 'Commission revenue', type: 'revenue', partyKinds: PAYEES },
  { code: 'platform_fee_revenue', name: 'Platform fee revenue', type: 'revenue', partyKinds: [] },
  { code: 'pa_fees_expense', name: 'Payment aggregator fees', type: 'expense', partyKinds: [] },
  { code: 'write_offs', name: 'Write-offs', type: 'expense', partyKinds: [] },
];

/** v2 (R2-03): what {Brand} pays into holds for its own promotions, less what comes back. */
export const CHART_V2_ADDED: AccountDef[] = [
  {
    code: 'promotion_expense',
    name: 'Promotions funded by the platform',
    type: 'expense',
    partyKinds: [],
  },
];

/**
 * v3 (R3-07, pro-subscription.md §2): the Pro subscription's charges, {Brand}'s own takings at the
 * aggregator outside escrow (so I4's escrow balance is untouched), and their revenue per vendor.
 */
export const CHART_V3_ADDED: AccountDef[] = [
  {
    code: 'own_funds_at_pa',
    name: "The platform's own takings at the payment aggregator (outside escrow)",
    type: 'asset',
    partyKinds: [],
  },
  {
    code: 'subscription_revenue',
    name: 'Pro subscription revenue',
    type: 'revenue',
    partyKinds: ['vendor'],
  },
];

/** v4 (R3-05): what sellers owe for ad invoices until their payouts recover it; the revenue. */
export const CHART_V4_ADDED: AccountDef[] = [
  {
    code: 'ads_receivable',
    name: 'Ad invoices receivable from sellers',
    type: 'asset',
    partyKinds: ['seller'],
  },
  {
    code: 'advertising_revenue',
    name: 'Sponsored placement revenue',
    type: 'revenue',
    partyKinds: [],
  },
];

/**
 * v5 (R3-17, adaptability.md §4.3, Q11): what a withholding head other than 194-O TDS and s.52
 * TCS withholds, owed to the government on the payee's behalf. One account; each head's postings
 * carry its own role (`wh:<code>`), so its balance and its return are read by head. Today's two
 * heads keep their accounts.
 */
export const CHART_V5_ADDED: AccountDef[] = [
  {
    code: 'withholding_payable',
    name: 'Other withholding heads payable (by head)',
    type: 'liability',
    partyKinds: PAYEES,
  },
];

/**
 * v6 (R3-16, adaptability.md §4.2): a levy besides GST {Brand} owes as the supplier, today a
 * s.9(5) supply's, owed to the government. One account keyed by levy code as `withholding_payable`
 * is by head: each levy's postings carry its own role (`levy:<code>`), so its balance and its
 * return are read by code. A registered supplier's own levy is in its supply, paid to it.
 */
export const CHART_V6_ADDED: AccountDef[] = [
  {
    code: 'levy_payable',
    name: 'Levies besides GST payable (by levy code)',
    type: 'liability',
    partyKinds: [],
  },
];

/**
 * v7 (plan TC-07, adaptability.md §4.3.1): labour levies (a welfare board's fee or cess on
 * work paid through the platform), owed to the board by levy code (`lab:<code>` roles) and kept per
 * payee, so a quarter's remittance and each worker's share are read from the postings; and what the
 * platform bears of them itself. Unused while every levy is off.
 */
export const CHART_V7_ADDED: AccountDef[] = [
  {
    code: 'labour_levy_payable',
    name: 'Labour levies payable to welfare boards (by levy code)',
    type: 'liability',
    partyKinds: PAYEES,
  },
  {
    code: 'labour_levy_expense',
    name: 'Labour levies borne by the platform',
    type: 'expense',
    partyKinds: PAYEES,
  },
];

/**
 * v8 (plan TF-13, inspection-fees.md §4): what {Brand} earns from a service it supplies
 * to a customer in its own name (a paid inspection), when its hold is earned (F-earn). It settles
 * to {Brand}'s bank with the rest of the platform's share at the aggregator (F5).
 */
export const CHART_V8_ADDED: AccountDef[] = [
  {
    code: 'platform_service_revenue',
    name: "The platform's own services to customers (paid inspections)",
    type: 'revenue',
    partyKinds: [],
  },
];

/**
 * v9 (plan FG-12, money-edges.md M2): what a payee owes back once {Brand} refunded its
 * buyer from its own money after the hold was paid out. Recovered from the payee's next releases
 * (Dr vendor_payable), or written off by two Finance people (Dr write_offs).
 */
export const CHART_V9_ADDED: AccountDef[] = [
  {
    code: 'payee_set_off_receivable',
    name: 'Refunds owed back by payees, set off against their payouts',
    type: 'asset',
    partyKinds: PAYEES,
  },
];

export const CHART: AccountDef[] = [
  ...CHART_V1,
  ...CHART_V2_ADDED,
  ...CHART_V3_ADDED,
  ...CHART_V4_ADDED,
  ...CHART_V5_ADDED,
  ...CHART_V6_ADDED,
  ...CHART_V7_ADDED,
  ...CHART_V8_ADDED,
  ...CHART_V9_ADDED,
];

/** The chart version that added an account. */
function versionOf(account: AccountDef): number {
  if (CHART_V1.includes(account)) return 1;
  if (CHART_V2_ADDED.includes(account)) return 2;
  if (CHART_V3_ADDED.includes(account)) return 3;
  if (CHART_V4_ADDED.includes(account)) return 4;
  if (CHART_V5_ADDED.includes(account)) return 5;
  if (CHART_V6_ADDED.includes(account)) return 6;
  if (CHART_V7_ADDED.includes(account)) return 7;
  return CHART_V8_ADDED.includes(account) ? 8 : 9;
}

export const normalBalanceOf = (type: AccountType): 'debit' | 'credit' =>
  type === 'asset' || type === 'expense' ? 'debit' : 'credit';

/** Inserts accounts that are missing. Existing accounts are never changed. */
export async function ensureChart(db: Db): Promise<number> {
  const rows = await db
    .insert(ledgerAccounts)
    .values(
      CHART.map((account) => ({
        ...account,
        normalBalance: normalBalanceOf(account.type),
        chartVersion: versionOf(account),
      })),
    )
    .onConflictDoNothing()
    .returning({ code: ledgerAccounts.code });
  return rows.length;
}
