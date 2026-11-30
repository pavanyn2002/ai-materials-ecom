// Statement public API (TF-UI-11): a customer's payments and refunds at Payments, each labelled by
// the module that owns what it paid for. It has no tables; other modules reach it only through what
// is exported here.
export {
  ledgerUnavailable,
  paymentsCustomerLedger,
  unavailableCustomerLedger,
  type Custody,
  type CustomerLedger,
  type CustomerLedgerGateway,
  type HoldPurpose,
  type LedgerHold,
  type LedgerRefund,
  type RefundKind,
} from './ledger';
export {
  PAYMENT_STATUSES,
  REFUND_STATUSES,
  refsToName,
  statementLines,
  subjectKey,
  type HoldRef,
  type LineStatus,
  type StatementLine,
  type StatementSubject,
  type Subjects,
} from './rules';
export {
  createCustomerStatement,
  type CustomerStatement,
  type CustomerStatements,
  type StatementPorts,
} from './service';
export { registerStatementRoutes } from './routes';
