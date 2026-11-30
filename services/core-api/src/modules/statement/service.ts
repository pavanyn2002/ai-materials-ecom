// The customer's statement (TF-UI-11): their money at Payments, each line labelled by the module
// that owns what it paid for. The labels come through a port the composition root fills, asking
// each owner by id and customer together, so a reference that is not the customer's names nothing.
import type { CustomerLedgerGateway } from './ledger';
import {
  refsToName,
  statementLines,
  type HoldRef,
  type StatementLine,
  type Subjects,
} from './rules';

export interface StatementPorts {
  ledger: CustomerLedgerGateway;
  /** What each hold paid for, only where it is this customer's own (by id and customer). */
  subjects(customerId: string, refs: readonly HoldRef[]): Promise<Subjects>;
}

export interface CustomerStatement {
  /** Payments listed only its newest holds or refunds: older lines are not here. */
  truncated: boolean;
  /** What Payments holds of the customer's money now. */
  heldPaise: bigint;
  /** Refunds asked for and not yet completed. */
  refundingPaise: bigint;
  lines: StatementLine[];
}

export function createCustomerStatement(ports: StatementPorts) {
  return {
    async of(customerId: string, requestId?: string): Promise<CustomerStatement> {
      const ledger = await ports.ledger.statement(customerId, requestId);
      const refs = refsToName(customerId, ledger.holds);
      const subjects: Subjects =
        refs.length > 0 ? await ports.subjects(customerId, refs) : new Map();
      return {
        truncated: ledger.truncated,
        heldPaise: ledger.heldPaise,
        refundingPaise: ledger.refundingPaise,
        lines: statementLines(customerId, ledger, subjects),
      };
    },
  };
}

export type CustomerStatements = ReturnType<typeof createCustomerStatement>;
