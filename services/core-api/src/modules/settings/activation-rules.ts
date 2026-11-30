// A value's life (docs/design/configuration.md §3, C4, C5, D33): drafted, then activated by one
// person or a second one; never edited in place. Who may do what, and when a dated row may start.
// Pure.
import type { Permission } from '@platform/authz';
import { AppError, stateMachine } from '@platform/kernel';
import { editPermission, needsTwo, type SettingDefinition } from './registry';

export const VALUE_STATUSES = ['draft', 'active', 'rejected', 'withdrawn'] as const;
export type ValueStatus = (typeof VALUE_STATUSES)[number];

export const VALUE = stateMachine<ValueStatus>('setting value', {
  draft: ['active', 'rejected', 'withdrawn'],
  active: ['withdrawn'],
  rejected: [],
  withdrawn: [],
});

/** C4: longer than any reader's cache can be stale (C9). */
export const DATED_LEAD_MS = 5 * 60_000;
/** The migration's and packs' seeded rows (C6) are activated by the system. */
export const SYSTEM = 'system';

export interface SettingsActor {
  id: string;
  permissions: readonly Permission[];
  requestId?: string | undefined;
}

const forbidden = (message: string) => new AppError('FORBIDDEN', 403, message);
const has = (actor: SettingsActor, p: Permission) => actor.permissions.includes(p);

/** What drafting a key needs: its edit permission, Finance's for statutory keys (§4). */
export function assertMayEdit(definition: SettingDefinition, actor: SettingsActor): void {
  const permission = editPermission(definition);
  if (!has(actor, permission)) throw forbidden(`Changing this needs ${permission}.`);
}

/** C4 and §3: a dated draft starts at least five minutes on; statutory drafts cite their source. */
export function assertDraftable(
  definition: SettingDefinition,
  input: { validFrom?: Date | undefined; citation?: string | undefined },
  now: Date,
): void {
  if (definition.timing === 'immediate' && input.validFrom) {
    throw new AppError('SETTING_INVALID', 422, 'This setting starts when it is activated.', {
      problems: ['validFrom is only for dated settings'],
    });
  }
  if (definition.timing === 'dated') assertStartsLater(input.validFrom, now);
  if (definition.key.startsWith('invoice.series.') && !isFinancialYearStart(input.validFrom!)) {
    throw new AppError(
      'SETTING_INVALID',
      422,
      'An invoice series changes only from the start of a financial year: 1 April, 00:00 IST.',
      { problems: ['validFrom must be 1 April 00:00 IST (Rule 46: one series a year)'] },
    );
  }
  if (definition.kind === 'statutory' && !input.citation?.trim()) {
    throw new AppError('SETTING_INVALID', 422, 'A statutory value cites its source.', {
      problems: ['citation is required'],
    });
  }
}

const IST_OFFSET_MS = 330 * 60_000;

/** 1 April 00:00 IST exactly: when a financial year, and so an invoice series, starts. */
export function isFinancialYearStart(at: Date): boolean {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  return ist.getUTCMonth() === 3 && ist.getUTCDate() === 1 && ist.getTime() % 86_400_000 === 0;
}

/** C4: a dated row starts at least five minutes after now (its activation), never earlier. */
export function assertStartsLater(validFrom: Date | null | undefined, now: Date): void {
  if (!validFrom || validFrom.getTime() < now.getTime() + DATED_LEAD_MS) {
    throw new AppError(
      'SETTING_DATE_TOO_SOON',
      422,
      'A dated value starts at least five minutes from now.',
    );
  }
}

/** C5: who may activate a draft. A two-person key's creator never activates their own row. */
export function assertMayActivate(
  definition: SettingDefinition,
  row: { createdBy: string },
  actor: SettingsActor,
): void {
  assertMayEdit(definition, actor);
  if (!needsTwo(definition)) return;
  if (!has(actor, 'config:activate')) throw forbidden('Activating needs config:activate.');
  if (row.createdBy === actor.id) {
    throw new AppError(
      'SECOND_PERSON_REQUIRED',
      403,
      'Someone other than its author activates this value.',
    );
  }
}

/**
 * §3: who may turn a draft down: a holder of `config:activate` who may also edit the key (and
 * Finance for statutory keys), as for activation; the author may reject their own draft.
 */
export function assertMayReject(
  definition: SettingDefinition,
  row: { status: ValueStatus },
  actor: SettingsActor,
): void {
  VALUE.assert(row.status, 'rejected');
  assertMayEdit(definition, actor);
  if (!has(actor, 'config:activate')) throw forbidden('Rejecting needs config:activate.');
}

/**
 * §3: a draft is withdrawn by its author; an active row only before it starts, by a holder of
 * `config:activate` who did not activate it when two people decide (a row in force is replaced by
 * a new row instead).
 */
export function assertMayWithdraw(
  definition: SettingDefinition,
  row: {
    status: ValueStatus;
    createdBy: string;
    activatedBy: string | null;
    validFrom: Date | null;
  },
  actor: SettingsActor,
  now: Date,
): void {
  VALUE.assert(row.status, 'withdrawn');
  if (row.status === 'draft') {
    if (row.createdBy !== actor.id) throw forbidden('Only its author withdraws a draft.');
    return;
  }
  if (!row.validFrom || row.validFrom <= now) {
    throw new AppError(
      'SETTING_IN_FORCE',
      409,
      'This value is already in force; add a new value instead.',
    );
  }
  assertMayEdit(definition, actor);
  if (!has(actor, 'config:activate')) throw forbidden('Withdrawing needs config:activate.');
  if (needsTwo(definition) && row.activatedBy === actor.id) {
    throw new AppError(
      'SECOND_PERSON_REQUIRED',
      403,
      'Someone other than its activator withdraws it.',
    );
  }
}
