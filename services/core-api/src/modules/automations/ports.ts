// What automations ask of other modules (docs/design/adaptability.md §6.3), wired in app.ts over
// their services (src/automation-ports.ts), so this module reads no other module's tables. Every
// write runs in the caller's transaction (the run's), so a run and what it did commit together.

import type { Tx } from '@platform/outbox';
import type { CustomFieldValue, KnownEvent } from '@platform/contracts';
import type { STAFF_LISTS, TICKET_TEAMS } from './kinds';

/** A record an event is about: its type (a custom-field record type) and id. */
export interface RecordRef {
  type: string;
  id: string;
}

/** A record's core facts, as conditions and actions read them; `custom` stays server-side. */
export interface AutomationRecord extends RecordRef {
  state: string;
  serviceCode: string | null;
  city: string | null;
  customerId: string | null;
  vendorOrgId: string | null;
  /** The lead's agent or the ticket's assignee, where the record has one. */
  assigneeId: string | null;
  custom: Readonly<Record<string, unknown>>;
}

/** Who an action acts as: the rule (audits name it). */
export interface AutomationActor {
  type: 'system';
  id: string;
  requestId: string;
}

export interface AutomationPorts {
  /** The record an allow-listed event is about, or null (pure). */
  recordOf(event: KnownEvent): RecordRef | null;
  /** The record's facts, or null when it is gone. */
  loadRecord(tx: Tx, ref: RecordRef): Promise<AutomationRecord | null>;
  /** A lead's agent or a ticket's team and assignee (CRM's and Support's own moves). */
  assign(
    tx: Tx,
    input: {
      target: 'lead' | 'ticket';
      record: AutomationRecord;
      userId: string;
      team?: (typeof TICKET_TEAMS)[number] | undefined;
    },
    actor: AutomationActor,
  ): Promise<void>;
  /** Open leads or tickets each person holds (least open). */
  openCounts(
    tx: Tx,
    target: 'lead' | 'ticket',
    userIds: readonly string[],
  ): Promise<ReadonlyMap<string, number>>;
  /** Whether the record is the target's kind (a lead for `lead`, a ticket for `ticket`). */
  isTarget(target: 'lead' | 'ticket', record: RecordRef): boolean;
  /** A lead's next follow-up (`core:lead_follow_up_hours`), through CRM. */
  followUp(tx: Tx, record: AutomationRecord, at: Date, actor: AutomationActor): Promise<void>;
  /**
   * A custom field's value through the customise module's write (validated, audited, announced
   * when exposed), as staff holding the field's write permission: its author was checked for it
   * when the rule was drafted.
   */
  writeField(
    tx: Tx,
    input: { record: AutomationRecord; field: string; value: CustomFieldValue },
    actor: AutomationActor,
  ): Promise<void>;
  /**
   * Whether staff holding these permissions read a custom field (`<recordType>.<field>`): one in
   * force and not deleted, its staffRead and its record type's own read permission. The dry run
   * asks it before a person's condition reads a field's values. Unset: no field is readable.
   */
  mayReadField?(key: string, permissions: readonly string[]): boolean;
}

/** One person or address a notification goes to. */
export type NotifyTarget = { ref: string } | { list: (typeof STAFF_LISTS)[number] };

/** Comms' send (its internal route): consent, quiet hours and DLT are Comms' at send. */
export interface AutomationNotifier {
  /**
   * Sends the template to each target, each with its own dedupe key (`<prefix>:<target>`), so a
   * retry never sends twice; throws when Comms or Identity cannot be reached.
   */
  send(input: {
    templateKey: string;
    targets: readonly NotifyTarget[];
    variables: Readonly<Record<string, unknown>>;
    dedupePrefix: string;
  }): Promise<{ sent: number; suppressed: number; unreachable: number }>;
}
