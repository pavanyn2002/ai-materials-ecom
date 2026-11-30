// A definition item's life (docs/design/adaptability.md §3, A1, A2, A5; configuration.md C4, C5):
// drafted, then activated by its author (one-person kinds) or by a second person; superseded by a
// newer revision, retired (by a second person when it took two, through a retire request), or
// disabled by the system when the release no longer offers what it names. A revision is never
// edited. Who may do what. Pure.
import { AppError, stateMachine } from '@platform/kernel';
import type { SettingsActor } from '../settings';
import { needsTwo, parseBody, type ItemKind } from './kinds';

export const ITEM_STATUSES = [
  'draft',
  'active',
  'superseded',
  'rejected',
  'withdrawn',
  'disabled',
] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

/**
 * `withdrawn` from `draft` is the author taking it back; from `active` it is the item retired (no
 * revision in force, the shipped default applies). `draft → disabled` is a draft of a kind the
 * release no longer has, taken off the queue at boot.
 */
export const ITEM = stateMachine<ItemStatus>('definition item', {
  draft: ['active', 'rejected', 'withdrawn', 'disabled'],
  active: ['superseded', 'withdrawn', 'disabled'],
  superseded: [],
  rejected: [],
  withdrawn: [],
  disabled: [],
});

/** Who acts on the register: staff, or the system at boot. */
export type ItemActor = SettingsActor;
/** Boot's disabling (A5) is the system's. */
export const SYSTEM = 'system';
/** C4: a dated revision starts at least this long after it is drafted and activated. */
export const DATED_LEAD_MS = 5 * 60_000;

const forbidden = (message: string) => new AppError('FORBIDDEN', 403, message);
const has = (actor: ItemActor, permission: string) =>
  (actor.permissions as readonly string[]).includes(permission);

/** §3: drafting needs the kind's permission, and Finance's for statutory kinds. */
export function assertMayEdit(kind: ItemKind, actor: ItemActor): void {
  if (!has(actor, kind.permission)) throw forbidden(`Changing this needs ${kind.permission}.`);
  if (kind.statutory && !has(actor, 'config:tax:manage')) {
    throw forbidden('Changing statutory structure needs config:tax:manage.');
  }
}

/** C4 and A8: a dated draft starts at least five minutes on; statutory drafts cite their source. */
export function assertDraftable(
  kind: ItemKind,
  input: { validFrom?: Date | undefined; citation?: string | undefined },
  now: Date,
): void {
  if (!kind.dated && input.validFrom) {
    throw new AppError('ITEM_INVALID', 422, 'This kind is in force when it is activated.', {
      problems: ['validFrom is only for dated kinds'],
    });
  }
  if (kind.dated) assertStartsLater(input.validFrom, now);
  if (kind.statutory && !input.citation?.trim()) {
    throw new AppError('ITEM_INVALID', 422, 'Statutory structure cites its source.', {
      problems: ['citation is required'],
    });
  }
}

/** C4: a dated revision starts at least five minutes after now, never earlier. */
export function assertStartsLater(validFrom: Date | null | undefined, now: Date): void {
  if (!validFrom || validFrom.getTime() < now.getTime() + DATED_LEAD_MS) {
    throw new AppError(
      'ITEM_DATE_TOO_SOON',
      422,
      'A dated revision starts at least five minutes from now.',
    );
  }
}

/**
 * A2, C5: who activates a draft. A two-person revision needs a holder of `config:activate` and the
 * kind's permission who did not draft it; a one-person revision, anyone who may edit the kind.
 */
export function assertMayActivate(
  kind: ItemKind,
  row: { status: ItemStatus; createdBy: string; twoPerson: boolean },
  actor: ItemActor,
): void {
  ITEM.assert(row.status, 'active');
  assertMayEdit(kind, actor);
  if (!row.twoPerson) return;
  if (!has(actor, 'config:activate')) throw forbidden('Activating needs config:activate.');
  if (row.createdBy === actor.id) {
    throw new AppError(
      'SECOND_PERSON_REQUIRED',
      403,
      'Someone other than its author activates this definition.',
    );
  }
}

/** §3: a draft is turned down by a holder of `config:activate` who may edit the kind. */
export function assertMayReject(
  kind: ItemKind,
  row: { status: ItemStatus },
  actor: ItemActor,
): void {
  ITEM.assert(row.status, 'rejected');
  assertMayEdit(kind, actor);
  if (!has(actor, 'config:activate')) throw forbidden('Rejecting needs config:activate.');
}

/**
 * A draft is withdrawn by its author alone. An active revision is retired by a holder of
 * `config:activate` who may edit the kind, once it is in force (a dated revision that has not
 * started is replaced by a new revision instead, so the one before stays in force meanwhile);
 * when `retireNeedsTwo`, that holder only asks, and another one confirms (the service).
 */
export function assertMayWithdraw(
  kind: ItemKind | undefined,
  row: { status: ItemStatus; createdBy: string; validFrom: Date | null },
  actor: ItemActor,
  now: Date,
): void {
  ITEM.assert(row.status, 'withdrawn');
  if (row.status === 'draft') {
    if (row.createdBy !== actor.id) throw forbidden('Only its author withdraws a draft.');
    return;
  }
  if (!kind) throw new AppError('ITEM_KIND_UNKNOWN', 409, 'This kind is not in this release.');
  assertMayEdit(kind, actor);
  if (!has(actor, 'config:activate')) throw forbidden('Retiring needs config:activate.');
  if (!row.validFrom || row.validFrom > now) {
    throw new AppError(
      'ITEM_NOT_STARTED',
      409,
      'This revision has not started yet; draft a new revision instead.',
    );
  }
}

/**
 * A retire request's body (R3-11 ADAPT-1): a draft of the item's key that, activated by a second
 * person, retires the revision it names instead of coming into force. It goes along the ITEM
 * machine as any draft (rejected, withdrawn by its author, stale once another revision is in
 * force); no kind's body has this member, and a draft carrying it is refused.
 */
export const RETIRE_REQUEST = '$retire';

export const retireRequestBody = (revision: number) => ({ [RETIRE_REQUEST]: { revision } });

/** Whether a body is a retire request's (or claims to be). */
export const isRetireRequest = (body: unknown): boolean =>
  body !== null &&
  typeof body === 'object' &&
  !Array.isArray(body) &&
  Object.prototype.hasOwnProperty.call(body, RETIRE_REQUEST);

/**
 * R3-11 ADAPT-1, D-ADAPT-3: retiring the revision in force takes a second person when that
 * revision did, when its body would from nothing (an approval policy always, CD-7; a stage
 * template with a milestone plan or statutory documents; a reviewed translation pack; a sensitive
 * field; an automation calling out), or when this release cannot read it to say.
 */
export function retireNeedsTwo(kind: ItemKind, row: { body: unknown; twoPerson: boolean }) {
  if (row.twoPerson) return true;
  const parsed = parseBody(kind, row.body);
  return parsed.ok ? needsTwo(kind, parsed.body, null) : true;
}

/**
 * A1: a draft activates only over the revision it was drafted against, so a change made in the
 * meantime is never overwritten unseen.
 */
export function assertCurrent(
  row: { baseRevision: number | null },
  inForce: { revision: number } | null,
): void {
  if ((inForce?.revision ?? null) !== row.baseRevision) {
    throw new AppError(
      'ITEM_STALE',
      409,
      'Another revision was activated or retired since this draft was made; draft it again.',
    );
  }
}
