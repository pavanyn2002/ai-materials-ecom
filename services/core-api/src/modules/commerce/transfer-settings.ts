// Branch stock transfers' settings (docs/design/branch-transfers.md §5; plan TD-21): the
// feature's switch per supplier (`party:<seller org id>`), off until a supplier with two or more
// pickup addresses asks for it (owner, 2026-11-11), and each number. Each is a shipped default
// until someone edits it; each is for the owner to confirm.
import { boolean, defineSetting, int, type SettingDefinition, type SettingType } from '../settings';
import {
  OVERDUE_DAYS,
  OVERDUE_DAYS_CEILING,
  REVERSE_DAYS,
  REVERSE_DAYS_CEILING,
  TRANSFER_WRITES,
} from './transfer-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'public' | 'group' | 'label' | 'help' | 'scopes'
>;
/** A limit Commerce edits alone, in force once saved (settings.ts's `limit`). */
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'commerce:manage',
    ...d,
  });

const GROUP = 'Offers › Branch transfers';

export const TRANSFERS_ENABLED = limit({
  key: 'commerce.transfers.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Suppliers may move stock between their own pickup addresses',
  // Owner to confirm the default.
  help: 'On: a supplier sends units from one of its addresses to another, receives them with any shortfall or damage, cancels or reverses. Off: nothing new is sent; transfers already on the way are still received or cancelled. Switch it on per supplier with two or more addresses, scope party:<seller org id>.',
});

export const TRANSFERS_INTER_STATE = limit({
  key: 'commerce.transfers.inter_state',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Transfers between addresses in different states',
  // Owner to confirm the default.
  help: 'Off: refused, as under GST such a movement is a supply with its own tax invoice and e-way bill, which this feature does not issue. On: allowed for a supplier that raises them itself. Per supplier.',
});

export const TRANSFER_REVERSE_DAYS = limit({
  key: 'commerce.transfers.reverse_days',
  type: int({ min: 0, max: REVERSE_DAYS_CEILING }),
  unit: 'days',
  default: REVERSE_DAYS,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Days a received transfer may be reversed',
  // Owner to confirm the default.
  help: 'From its receipt; 0: never. Per supplier.',
});

export const TRANSFER_REVERSE_RESTORES = limit({
  key: 'commerce.transfers.reverse_restores_discrepancy',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'A reversal puts damaged and missing units back too',
  // Owner to confirm the default.
  help: 'Off: reversing a received transfer takes the units received off the destination and puts only those back; damaged and missing units stay written off. On: every unit sent goes back to the source, for a transfer booked in error when nothing left. Per supplier.',
});

export const TRANSFER_OVERDUE_DAYS = limit({
  key: 'commerce.transfers.overdue_days',
  type: int({ min: 1, max: OVERDUE_DAYS_CEILING }),
  unit: 'days',
  default: OVERDUE_DAYS,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Days in transit before a transfer is flagged',
  // Owner to confirm the default.
  help: 'Seller Hub marks it overdue to chase. Per supplier.',
});

export const TRANSFER_RECEIVER_DIFFERS = limit({
  key: 'commerce.transfers.receiver_must_differ',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Someone other than the sender receives a transfer',
  // Owner to confirm the default.
  help: 'On: the person who sent it cannot record its receipt. Per supplier.',
});

export const TRANSFER_WRITES_PER_HOUR = limit({
  key: 'commerce.transfers.writes_per_hour',
  type: int({ min: 5, max: 10_000 }),
  unit: 'count',
  default: TRANSFER_WRITES,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Transfer steps a person may take an hour',
  // Owner to confirm the default.
  help: 'Sends, receipts, cancellations and reversals by one person.',
});

export const transferSettings = [
  TRANSFERS_ENABLED,
  TRANSFERS_INTER_STATE,
  TRANSFER_REVERSE_DAYS,
  TRANSFER_REVERSE_RESTORES,
  TRANSFER_OVERDUE_DAYS,
  TRANSFER_RECEIVER_DIFFERS,
  TRANSFER_WRITES_PER_HOUR,
] as const;
