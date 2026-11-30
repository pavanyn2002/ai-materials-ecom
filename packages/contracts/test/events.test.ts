import { describe, expect, it } from 'vitest';
import {
  ApprovalStepOpenedV1,
  ConfigItemActivatedV1,
  ContractTerminatedV1,
  CustomFieldValueSetV1,
  defineEvent,
  EnquiryMovedV1,
  parseEvent,
  ProjectCancelledV1,
  StageSlaBreachedV1,
  UserCreatedV1,
} from '../src/index';
import { z } from 'zod';

const validEnvelope = {
  id: 'evt_01JABCDEF0123456789ABCDEFG',
  type: 'identity.user.created.v1',
  occurredAt: '2026-10-13T06:30:00.000Z',
  producer: 'identity',
  requestId: 'req_123',
  data: { userId: 'usr_01JABCDEF0123456789ABCDEFG', signupMethod: 'phone_otp' },
};

describe('identity.user.created.v1', () => {
  it('accepts a valid envelope', () => {
    const parsed = UserCreatedV1.schema.parse(validEnvelope);
    expect(parsed.data.userId).toBe('usr_01JABCDEF0123456789ABCDEFG');
  });

  it('rejects a user id without the usr_ prefix', () => {
    const bad = { ...validEnvelope, data: { ...validEnvelope.data, userId: 'org_123' } };
    expect(UserCreatedV1.schema.safeParse(bad).success).toBe(false);
  });

  it('rejects an envelope whose type does not match the schema', () => {
    const bad = { ...validEnvelope, type: 'identity.user.deleted.v1' };
    expect(UserCreatedV1.schema.safeParse(bad).success).toBe(false);
  });

  it('rejects unknown keys in data so producers cannot leak extra fields', () => {
    const bad = { ...validEnvelope, data: { ...validEnvelope.data, phone: '+919999999999' } };
    expect(UserCreatedV1.schema.safeParse(bad).success).toBe(false);
  });
});

describe('the envelope’s cause (adaptability.md §6.3)', () => {
  it('carries an automation’s cause and refuses anything else in it', () => {
    const causedBy = {
      kind: 'automation',
      rule: 'leads.idle',
      run: 'aru_01JABCDEF0123456789ABCDEFG',
    };
    const parsed = UserCreatedV1.schema.parse({ ...validEnvelope, causedBy });
    expect(parsed.causedBy).toEqual(causedBy);
    expect(UserCreatedV1.schema.parse(validEnvelope).causedBy).toBeUndefined();
    expect(
      UserCreatedV1.schema.safeParse({ ...validEnvelope, causedBy: { ...causedBy, by: 'x' } })
        .success,
    ).toBe(false);
    expect(
      UserCreatedV1.schema.safeParse({
        ...validEnvelope,
        causedBy: { ...causedBy, kind: 'person' },
      }).success,
    ).toBe(false);
  });
});

describe('defineEvent', () => {
  it('rejects a type that is not <service>.<entity>.<action>.v<n>', () => {
    expect(() => defineEvent('UserCreated', z.object({}))).toThrow(/event type/i);
    expect(() => defineEvent('identity.user.created', z.object({}))).toThrow(/event type/i);
  });
});

describe('parseEvent', () => {
  it('validates a registered event by its type', () => {
    const result = parseEvent(validEnvelope);
    expect(result.ok).toBe(true);
  });

  it('returns an error for an unregistered type instead of throwing', () => {
    const result = parseEvent({ ...validEnvelope, type: 'nobody.thing.happened.v1' });
    expect(result).toEqual({
      ok: false,
      error: 'UNKNOWN_EVENT_TYPE',
      type: 'nobody.thing.happened.v1',
    });
  });

  it('returns an error for a registered type with an invalid body', () => {
    const result = parseEvent({ ...validEnvelope, data: {} });
    expect(result.ok).toBe(false);
  });
});

// A definition item's change (docs/design/adaptability.md §3): never its body.
describe('config.item.activated.v1', () => {
  const envelope = {
    id: 'evt_01JABCDEF0123456789ABCDEFG',
    type: 'config.item.activated.v1',
    occurredAt: '2026-10-26T06:30:00.000Z',
    producer: 'core-api',
    data: {
      kind: 'approval_policy',
      key: 'projects.quote.review',
      itemId: 'cfi_01JABCDEF0123456789ABCDEFG',
      revision: 2,
      action: 'activated',
      validFrom: '2026-10-26T06:30:00.000Z',
    },
  };

  it('is registered and carries the revision, never the body', () => {
    expect(parseEvent(envelope).ok).toBe(true);
    expect(
      ConfigItemActivatedV1.schema.safeParse({ ...envelope, data: { ...envelope.data, body: {} } })
        .success,
    ).toBe(false);
  });

  it('names a disabled or retired item without a start', () => {
    const disabled = { ...envelope.data, action: 'disabled', validFrom: null };
    expect(ConfigItemActivatedV1.schema.safeParse({ ...envelope, data: disabled }).success).toBe(
      true,
    );
    const unknown = { ...envelope.data, action: 'deleted' };
    expect(ConfigItemActivatedV1.schema.safeParse({ ...envelope, data: unknown }).success).toBe(
      false,
    );
  });
});

// A stage's SLA breach (docs/design/adaptability.md §5.1, R3-20): ids, codes and times only.
describe('projects.stage.sla_breached.v1', () => {
  const envelope = {
    id: 'evt_01JABCDEF0123456789ABCDEFG',
    type: 'projects.stage.sla_breached.v1',
    occurredAt: '2026-10-26T06:30:00.000Z',
    producer: 'core-api',
    data: {
      entryId: 'pse_01JABCDEF0123456789ABCDEFG',
      subjectKind: 'project',
      subjectId: 'prj_01JABCDEF0123456789ABCDEFG',
      milestoneId: null,
      stageCode: 'survey',
      state: 'requested',
      customerId: 'usr_01JABCDEF0123456789ABCDEFG',
      vendorOrgId: null,
      templateItemId: 'cfi_01JABCDEF0123456789ABCDEFG',
      templateRevision: 2,
      enteredAt: '2026-10-24T06:30:00.000Z',
      dueAt: '2026-10-26T06:30:00.000Z',
    },
  };

  it('is registered', () => {
    expect(parseEvent(envelope).ok).toBe(true);
    expect(StageSlaBreachedV1.type).toBe('projects.stage.sla_breached.v1');
  });

  it('names a project or a quick job only', () => {
    const lead = { ...envelope.data, subjectId: 'led_01JABCDEF0123456789ABCDEFG' };
    expect(StageSlaBreachedV1.schema.safeParse({ ...envelope, data: lead }).success).toBe(false);
  });
});

// A cancelled project's contract ended (docs/design/milestones.md §3b, TP-07): ids and who
// cancelled; never the reason.
describe('projects.contract.terminated.v1', () => {
  const envelope = {
    id: 'evt_01JABCDEF0123456789ABCDEFG',
    type: 'projects.contract.terminated.v1',
    occurredAt: '2026-10-30T06:30:00.000Z',
    producer: 'core-api',
    data: {
      projectId: 'prj_01JABCDEF0123456789ABCDEFG',
      contractId: 'pct_01JABCDEF0123456789ABCDEFG',
      customerId: 'usr_01JABCDEF0123456789ABCDEFG',
      vendorOrgId: 'org_01JABCDEF0123456789ABCDEFG',
      cause: 'approved',
    },
  };

  it('is registered', () => {
    expect(parseEvent(envelope).ok).toBe(true);
    expect(ContractTerminatedV1.type).toBe('projects.contract.terminated.v1');
  });

  it('carries no reason and names who cancelled from a closed list', () => {
    const reason = { ...envelope.data, reason: 'Changed my mind' };
    expect(ContractTerminatedV1.schema.safeParse({ ...envelope, data: reason }).success).toBe(
      false,
    );
    const cause = { ...envelope.data, cause: 'vendor' };
    expect(ContractTerminatedV1.schema.safeParse({ ...envelope, data: cause }).success).toBe(false);
  });
});

// A custom field's value, for fields exposed in events (docs/design/adaptability.md §6.1, CD-2).
describe('customise.field_value.set.v1', () => {
  const envelope = {
    id: 'evt_01JABCDEF0123456789ABCDEFG',
    type: 'customise.field_value.set.v1',
    occurredAt: '2026-10-26T06:30:00.000Z',
    producer: 'core-api',
    data: {
      recordType: 'projects',
      recordId: 'prj_01JABCDEF0123456789ABCDEFG',
      field: 'projects.roof_type',
      itemId: 'cfi_01JABCDEF0123456789ABCDEFG',
      revision: 1,
      personalData: 'none',
      value: 'rcc',
      redacted: false,
      by: 'staff',
    },
  };

  it('is registered, carries a cleared value as null, and never who changed it', () => {
    expect(parseEvent(envelope).ok).toBe(true);
    const cleared = { ...envelope, data: { ...envelope.data, value: null } };
    expect(CustomFieldValueSetV1.schema.safeParse(cleared).success).toBe(true);
    const named = { ...envelope, data: { ...envelope.data, actorId: 'usr_x' } };
    expect(CustomFieldValueSetV1.schema.safeParse(named).success).toBe(false);
  });

  it('never carries a personal value: null and redacted, exactly for personal fields', () => {
    const parses = (data: Record<string, unknown>) =>
      CustomFieldValueSetV1.schema.safeParse({ ...envelope, data: { ...envelope.data, ...data } })
        .success;
    expect(parses({ personalData: 'direct', value: null, redacted: true })).toBe(true);
    expect(parses({ personalData: 'sensitive', value: null, redacted: true })).toBe(true);
    // A personal value, sent or merely not marked redacted, is refused.
    expect(parses({ personalData: 'direct', value: '+919876543210', redacted: true })).toBe(false);
    expect(parses({ personalData: 'direct', value: null, redacted: false })).toBe(false);
    // A field without personal data is never marked redacted.
    expect(parses({ personalData: 'none', value: null, redacted: true })).toBe(false);
    // Record types are table names: digits allowed after the first letter.
    expect(parses({ recordType: 'stage2_items' })).toBe(true);
  });
});

// An approval step opened, escalated or past its SLA (docs/design/adaptability.md §6.2).
describe('approvals.step.opened.v1', () => {
  const envelope = {
    id: 'evt_01JABCDEF0123456789ABCDEFG',
    type: 'approvals.step.opened.v1',
    occurredAt: '2026-10-27T06:30:00.000Z',
    producer: 'core-api',
    data: {
      approvalId: 'apr_01JABCDEF0123456789ABCDEFG',
      stepId: 'aps_01JABCDEF0123456789ABCDEFG',
      process: 'pricing.promotion.activate',
      subjectType: 'pricing_promotion',
      subjectId: 'prm_01JABCDEF0123456789ABCDEFG',
      stage: 1,
      stages: 2,
      need: 1,
      permissions: ['promotions:manage'],
      staffIds: [],
      fallback: false,
      amountPaise: '5000000',
      dueAt: '2026-10-28T06:30:00.000Z',
      cause: 'opened',
    },
  };
  const parses = (data: Record<string, unknown>) =>
    ApprovalStepOpenedV1.schema.safeParse({ ...envelope, data: { ...envelope.data, ...data } })
      .success;

  it('is registered, with or without an amount', () => {
    expect(parseEvent(envelope).ok).toBe(true);
    expect(parses({ amountPaise: null })).toBe(true);
    expect(parses({ cause: 'escalated' })).toBe(true);
  });

  it('carries no note and no more than six stages', () => {
    expect(parses({ note: 'Looks fine.' })).toBe(false);
    expect(parses({ stage: 7 })).toBe(false);
    expect(parses({ approvalId: 'cfi_01JABCDEF0123456789ABCDEFG' })).toBe(false);
    expect(parses({ amountPaise: '-5' })).toBe(false);
  });
});

// An enquiry's move on its fixed machine (docs/design/adaptability.md §5.2): ids, codes and
// states only, never the customer's message or an amount.
describe('enquiries.enquiry.moved.v1', () => {
  const envelope = {
    id: 'evt_01JABCDEF0123456789ABCDEFG',
    type: 'enquiries.enquiry.moved.v1',
    occurredAt: '2026-10-27T06:30:00.000Z',
    producer: 'core-api',
    data: {
      enquiryId: 'enq_01JABCDEF0123456789ABCDEFG',
      lineCode: 'venue',
      offeringId: 'eof_01JABCDEF0123456789ABCDEFG',
      partnerOrgId: 'org_01JABCDEF0123456789ABCDEFG',
      customerId: 'usr_01JABCDEF0123456789ABCDEFG',
      leadId: 'led_01JABCDEF0123456789ABCDEFG',
      from: null,
      to: 'new',
      by: 'customer',
    },
  };

  it('is registered; a new enquiry has no `from`', () => {
    expect(parseEvent(envelope).ok).toBe(true);
    const booked = {
      ...envelope,
      data: { ...envelope.data, from: 'booking_requested', to: 'booked', by: 'system' },
    };
    expect(EnquiryMovedV1.schema.safeParse(booked).success).toBe(true);
  });

  it('refuses the message, an amount and a state off the machine', () => {
    const parses = (data: Record<string, unknown>) =>
      EnquiryMovedV1.schema.safeParse({ ...envelope, data: { ...envelope.data, ...data } }).success;
    expect(parses({ message: 'Is it free on the 12th?' })).toBe(false);
    expect(parses({ amountPaise: '1180000' })).toBe(false);
    expect(parses({ to: 'paid' })).toBe(false);
    expect(parses({ lineCode: 'Venue' })).toBe(false);
  });
});

// A project's lifecycle (TP-09; projects.md §5): ids and codes only, never the cancel's reason, the
// issue's text or Ops' note.
describe('project lifecycle events', () => {
  const ids = {
    projectId: 'prj_01JABCDEF0123456789ABCDEFG',
    customerId: 'usr_01JABCDEF0123456789ABCDEFG',
    vendorOrgId: 'org_01JABCDEF0123456789ABCDEFG',
  };
  const milestone = { ...ids, milestoneId: 'pms_01JABCDEF0123456789ABCDEFG' };
  const envelope = (type: string, data: Record<string, unknown>) => ({
    id: 'evt_01JABCDEF0123456789ABCDEFG',
    type,
    occurredAt: '2026-10-30T06:30:00.000Z',
    producer: 'core-api',
    data,
  });
  const cancelled = { ...ids, by: 'staff', fromStatus: 'contracted', refunding: true };
  const cases: [string, Record<string, unknown>][] = [
    ['projects.project.completed.v1', ids],
    ['projects.project.cancelled.v1', cancelled],
    ['projects.milestone.issue_raised.v1', milestone],
    ['projects.milestone.issue_resolved.v1', { ...milestone, outcome: 'split' }],
    ['projects.review.reminder.v1', ids],
  ];

  it('are registered, and refuse any text', () => {
    for (const [type, data] of cases) {
      expect(parseEvent(envelope(type, data)).ok, type).toBe(true);
      for (const extra of [{ reason: 'Moving house' }, { issue: 'Cracked grout' }, { note: 'x' }]) {
        expect(parseEvent(envelope(type, { ...data, ...extra })).ok, type).toBe(false);
      }
    }
  });

  it('name a cancel before a contract without a vendor, and only open statuses', () => {
    const parses = (data: Record<string, unknown>) =>
      ProjectCancelledV1.schema.safeParse(envelope(ProjectCancelledV1.type, data)).success;
    const before = { ...cancelled, vendorOrgId: null, by: 'customer', fromStatus: 'requested' };
    expect(parses(before)).toBe(true);
    for (const fromStatus of ['completed', 'cancelled']) {
      expect(parses({ ...cancelled, fromStatus }), fromStatus).toBe(false);
    }
  });
});

// The money steps (TP-10; milestones.md §7): a funded milestone names its place and its schedule
// name for the receipt, with what was paid in; nothing else of the contract or the payment travels.
describe('projects.milestone.funded.v1', () => {
  const funded = {
    projectId: 'prj_01JABCDEF0123456789ABCDEFG',
    milestoneId: 'pms_01JABCDEF0123456789ABCDEFG',
    customerId: 'usr_01JABCDEF0123456789ABCDEFG',
    vendorOrgId: 'org_01JABCDEF0123456789ABCDEFG',
    position: 2,
    title: 'Tiling',
    amountPaise: '4720000',
  };
  const parses = (data: Record<string, unknown>) =>
    parseEvent({
      id: 'evt_01JABCDEF0123456789ABCDEFG',
      type: 'projects.milestone.funded.v1',
      occurredAt: '2026-10-30T06:30:00.000Z',
      producer: 'core-api',
      data,
    }).ok;

  it('is registered, with the schedule’s name and the amount paid in', () => {
    expect(parses(funded)).toBe(true);
  });

  it('refuses anything more, an overlong name, and a position or amount out of form', () => {
    for (const extra of [{ holdId: 'hold_1' }, { customerName: 'Asha' }, { method: 'upi' }]) {
      expect(parses({ ...funded, ...extra }), JSON.stringify(extra)).toBe(false);
    }
    expect(parses({ ...funded, title: '' })).toBe(true);
    for (const bad of [
      { title: 'x'.repeat(201) },
      { position: 0 },
      { position: 1.5 },
      { amountPaise: '-1' },
      { amountPaise: 4720000 },
    ]) {
      expect(parses({ ...funded, ...bad }), JSON.stringify(bad)).toBe(false);
    }
  });
});

// Customer-requested revisions and change decisions (TP-08; projects.md §14): ids
// and codes only, never the customer's message or a note.
describe('revision and change decision events', () => {
  const ids = {
    projectId: 'prj_01JABCDEF0123456789ABCDEFG',
    customerId: 'usr_01JABCDEF0123456789ABCDEFG',
    vendorOrgId: 'org_01JABCDEF0123456789ABCDEFG',
  };
  const request = { ...ids, requestId: 'prv_01JABCDEF0123456789ABCDEFG', phase: 'pre_contract' };
  const envelope = (type: string, data: Record<string, unknown>) => ({
    id: 'evt_01JABCDEF0123456789ABCDEFG',
    type,
    occurredAt: '2026-10-30T06:30:00.000Z',
    producer: 'core-api',
    data,
  });
  const cases: [string, Record<string, unknown>][] = [
    ['projects.revision.requested.v1', { ...request, reasonCode: 'price', triage: false }],
    ['projects.revision.decided.v1', { ...request, outcome: 'declined_by_ops', forwarded: false }],
    [
      'projects.change.decided.v1',
      { ...ids, changeId: 'pcr_01JABCDEF0123456789ABCDEFG', outcome: 'rejected' },
    ],
  ];

  it('are registered, and refuse any text', () => {
    for (const [type, data] of cases) {
      expect(parseEvent(envelope(type, data)).ok, type).toBe(true);
      for (const extra of [{ message: 'Cheaper tiles' }, { note: 'Too dear' }, { reason: 'x' }]) {
        expect(parseEvent(envelope(type, { ...data, ...extra })).ok, type).toBe(false);
      }
    }
  });

  it('name only known reasons, phases and outcomes', () => {
    const [requested, decided, change] = cases;
    expect(parseEvent(envelope(requested![0], { ...requested![1], reasonCode: 'mood' })).ok).toBe(
      false,
    );
    expect(parseEvent(envelope(decided![0], { ...decided![1], outcome: 'open' })).ok).toBe(false);
    expect(parseEvent(envelope(decided![0], { ...decided![1], phase: 'during' })).ok).toBe(false);
    expect(parseEvent(envelope(change![0], { ...change![1], outcome: 'proposed' })).ok).toBe(false);
  });
});

// The request and its quotes (TP-19; projects.md §5): who made a request, whether a quote revises
// one the customer had, and a vendor's quote not selected, with ids alone: never the winner or a
// price.
describe('request and quote message events', () => {
  const parses = (type: string, data: Record<string, unknown>) =>
    parseEvent({
      id: 'evt_01JABCDEF0123456789ABCDEFG',
      type,
      occurredAt: '2026-10-31T06:30:00.000Z',
      producer: 'core-api',
      data,
    }).ok;
  const ids = {
    projectId: 'prj_01JABCDEF0123456789ABCDEFG',
    customerId: 'usr_01JABCDEF0123456789ABCDEFG',
  };

  it('names the customer and who made a request in v2, and keeps v1 as it was', () => {
    const v1 = { projectId: ids.projectId, serviceCode: 'tiling', path: 'quote' };
    const v2 = { ...v1, customerId: ids.customerId, by: 'customer' };
    expect(parses('projects.project.requested.v1', v1)).toBe(true);
    expect(parses('projects.project.requested.v2', v2)).toBe(true);
    expect(parses('projects.project.requested.v2', { ...v2, by: 'staff' })).toBe(true);
    expect(parses('projects.project.requested.v2', { ...v2, by: 'system' })).toBe(false);
    expect(parses('projects.project.requested.v2', v1)).toBe(false);
    expect(parses('projects.project.requested.v2', { ...v2, phone: '9876543210' })).toBe(false);
  });

  it('says in v2 whether a quote revises one the customer had', () => {
    const v1 = {
      ...ids,
      quoteId: 'pqt_01JABCDEF0123456789ABCDEFG',
      vendorOrgId: 'org_01JABCDEF0123456789ABCDEFG',
      version: 2,
    };
    expect(parses('projects.quote.sent.v1', v1)).toBe(true);
    expect(parses('projects.quote.sent.v2', { ...v1, revised: false })).toBe(true);
    expect(parses('projects.quote.sent.v2', v1)).toBe(false);
    expect(parses('projects.quote.sent.v2', { ...v1, revised: 'yes' })).toBe(false);
  });

  it('refuses the winner or any price on a quote not selected', () => {
    const lost = {
      projectId: ids.projectId,
      quoteId: 'pqt_01JABCDEF0123456789ABCDEFG',
      vendorOrgId: 'org_01JABCDEF0123456789ABCDEFG',
    };
    expect(parses('projects.quote.not_selected.v1', lost)).toBe(true);
    for (const extra of [
      { winnerOrgId: 'org_01JABCDEF0123456789ABCDEFH' },
      { acceptedQuoteId: 'pqt_01JABCDEF0123456789ABCDEFH' },
      { totalPaise: '438075' },
      { customerId: ids.customerId },
    ]) {
      expect(
        parses('projects.quote.not_selected.v1', { ...lost, ...extra }),
        JSON.stringify(extra),
      ).toBe(false);
    }
  });
});
