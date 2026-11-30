// The customer's statement (TF-UI-11). Wired by the composition root (app.ts, R3-41): Payments'
// ledger, and what each hold paid for from the module that owns it. Every lookup is by id AND
// customer, so a reference that is not the signed-in customer's names nothing of anyone's.
import type { ZodApp } from '@platform/http';
import {
  createCustomerStatement,
  registerStatementRoutes,
  unavailableCustomerLedger,
  type CustomerStatements,
  type StatementPorts,
  type StatementSubject,
} from './modules/statement';
import type { Wiring } from './module-bag';
import type { CoreModules } from './app';

/**
 * Each purpose's subjects, the customer's own only, from the product that owns it (editions.md
 * §4.2): with a product off, its payments are named by their purpose alone (`other`, L18).
 */
export function statementSubjects(m: CoreModules): StatementPorts['subjects'] {
  return async (customerId, refs) => {
    const [goods, work] = await Promise.all([
      m.materialsLinks.statementSubjects(customerId, refs),
      m.projectsLinks.statementSubjects(customerId, refs),
    ]);
    // A project's materials order names its project and service when the project is the
    // customer's own as well; else neither.
    const projectIds = [...goods.values()].flatMap((s) =>
      s.kind === 'order' && s.projectId ? [s.projectId] : [],
    );
    const services = await m.projectsLinks.projectServices(customerId, projectIds);
    const found = new Map<string, StatementSubject>(work);
    for (const [key, subject] of goods) {
      const serviceCode =
        subject.kind === 'order' && subject.projectId ? services.get(subject.projectId) : undefined;
      found.set(
        key,
        subject.kind === 'order' && subject.projectId
          ? {
              ...subject,
              projectId: serviceCode === undefined ? null : subject.projectId,
              serviceCode: serviceCode ?? null,
            }
          : subject,
      );
    }
    return found;
  };
}

/** What statementCore adds to the module bag. */
export interface StatementCoreModules {
  customerStatement: CustomerStatements;
}

export function statementCore({ deps, m }: Wiring): StatementCoreModules {
  return {
    customerStatement: createCustomerStatement({
      ledger: deps.customerLedger ?? unavailableCustomerLedger(),
      subjects: statementSubjects(m),
    }),
  };
}

export function statementRoutes(app: ZodApp, { m }: Wiring): void {
  // A customer's payments and refunds, labelled (TF-UI-11).
  registerStatementRoutes(app, m.customerStatement);
}
