'use server';
// Ops' decisions on a vendor or seller (network.md §3, §4; ops-operations.md §4): a decision the
// state machine allows, the review of an adverse background check, a warning, and a vendor
// scorecard's exclusions and snapshots (vendor-scorecards.md V4, V5). Each checks the
// staff member may manage the network, calls core-api as them (which checks the state, records
// who acted and audits it) and comes back to the party with a notice or the refusal as a code.
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../../lib/messages';
import {
  isDecision,
  isWarningReason,
  networkError,
  noteOf,
  overrideReasonOf,
  tierOf,
} from '../../../../../lib/network';
import {
  exclusionNoteOf,
  isExclusionReason,
  isIndicator,
  isRecordKind,
  periodOf,
  scorecardError,
} from '../../../../../lib/scorecard';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;
const CHECK_ID = /^bgc_[0-9A-HJKMNP-TV-Z]{26}$/;
const LICENCE_ID = /^nlc_[0-9A-HJKMNP-TV-Z]{26}$/;
const MAX_LICENCE_NOTE = 500;
const EXCLUSION_ID = /^vsx_[0-9A-HJKMNP-TV-Z]{26}$/;
/** A record the scorecard names: its kind and its id (`milestone:pms_…`). */
const RECORD = /^([a-z]+):([A-Za-z0-9_]{1,40})$/;
const MAX_DECISION_NOTE = 1000;
const MAX_WARNING_NOTE = 500;

const back = (
  orgId: string,
  params: { notice?: NoticeCode; error?: string },
  anchor: string,
): never => redirect(`${withQuery(`/queues/network/${orgId}`, params)}${anchor}`);

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** The party from the form, and an API client for a staff member who may decide. */
async function context(form: FormData, anchor: string) {
  const orgId = text(form, 'orgId');
  if (!ORG_ID.test(orgId)) redirect('/queues/network');
  const staff = await requireStaff();
  if (!can(staff, 'network:manage')) back(orgId, { error: 'network_forbidden' }, anchor);
  return { orgId, api: coreApi(staff.token) };
}

export async function decideParty(form: FormData) {
  const { orgId, api } = await context(form, '#decide');
  const decision = text(form, 'decision');
  if (!isDecision(decision)) return back(orgId, { error: 'form' }, '#decide');
  const note = noteOf(text(form, 'note'), MAX_DECISION_NOTE);
  if (!note) return back(orgId, { error: 'decision_note' }, '#decide');
  // Only an approval takes an override; core-api audits its reason (network.md §3).
  const override = decision === 'approve' ? text(form, 'panNameOverride') : '';
  const reason = override ? overrideReasonOf(override) : null;
  if (override && !reason) return back(orgId, { error: 'pan_override' }, '#decide');
  // A trade buyer is approved with its tier, or none (trade-accounts.md T2); core-api checks it.
  const tier =
    decision === 'approve' && form.has('tradeTier') ? tierOf(text(form, 'tradeTier')) : undefined;
  if (form.has('tradeTier') && decision === 'approve' && tier === undefined) {
    return back(orgId, { error: 'tier_form' }, '#decide');
  }
  const { error } = await api.POST('/admin/network/parties/{orgId}/decision', {
    params: { path: { orgId } },
    body: {
      decision,
      note,
      ...(reason ? { panNameOverride: { reason } } : {}),
      ...(tier !== undefined ? { tradeTier: tier } : {}),
    },
  });
  if (error) back(orgId, { error: networkError(errorCode(error)) }, '#decide');
  back(orgId, { notice: `party_${decision}` }, '');
}

export async function reviewCheck(form: FormData) {
  const { orgId, api } = await context(form, '#checks');
  const checkId = text(form, 'checkId');
  const outcome = text(form, 'outcome');
  if (!CHECK_ID.test(checkId) || (outcome !== 'cleared' && outcome !== 'upheld')) {
    return back(orgId, { error: 'form' }, '#checks');
  }
  const note = noteOf(text(form, 'note'), MAX_DECISION_NOTE);
  if (!note) return back(orgId, { error: 'decision_note' }, '#checks');
  const { error } = await api.POST('/admin/network/checks/{checkId}/review', {
    params: { path: { checkId } },
    body: { outcome, note },
  });
  if (error) back(orgId, { error: networkError(errorCode(error)) }, '#checks');
  back(orgId, { notice: outcome === 'cleared' ? 'check_cleared' : 'check_upheld' }, '#checks');
}

/**
 * TC-06 (service-licences.md SL6): Ops verify a licence against its copy and the registrar's
 * record, or reject it with a note the business sees.
 */
export async function reviewLicence(form: FormData) {
  const { orgId, api } = await context(form, '#licences');
  const id = text(form, 'licenceId');
  const decision = text(form, 'decision');
  if (!LICENCE_ID.test(id) || (decision !== 'verify' && decision !== 'reject')) {
    return back(orgId, { error: 'form' }, '#licences');
  }
  const raw = text(form, 'note');
  const note = raw ? noteOf(raw, MAX_LICENCE_NOTE) : null;
  if ((raw && !note) || (decision === 'reject' && !note)) {
    return back(orgId, { error: 'decision_note' }, '#licences');
  }
  const { error } = await api.POST('/admin/network/licences/{id}/review', {
    params: { path: { id } },
    body: { decision, ...(note ? { note } : {}) },
  });
  if (error) back(orgId, { error: networkError(errorCode(error)) }, '#licences');
  back(
    orgId,
    { notice: decision === 'verify' ? 'licence_verified' : 'licence_rejected' },
    '#licences',
  );
}

/** A verified trade buyer's or vendor's tier, from those Pricing holds, or none (T2). */
export async function changeTradeTier(form: FormData) {
  const { orgId, api } = await context(form, '#tier');
  // core-api refuses a tier Pricing does not hold (TIER_UNKNOWN).
  const tier = tierOf(text(form, 'tier'));
  if (tier === undefined) return back(orgId, { error: 'tier_form' }, '#tier');
  const note = noteOf(text(form, 'note'), MAX_DECISION_NOTE);
  if (!note) return back(orgId, { error: 'decision_note' }, '#tier');
  const { error } = await api.POST('/admin/network/parties/{orgId}/trade-tier', {
    params: { path: { orgId } },
    body: { tier, note },
  });
  if (error) back(orgId, { error: networkError(errorCode(error)) }, '#tier');
  back(orgId, { notice: 'tier_changed' }, '#tier');
}

export async function issueWarning(form: FormData) {
  const { orgId, api } = await context(form, '#warn');
  const reason = text(form, 'reason');
  if (!isWarningReason(reason)) return back(orgId, { error: 'warning_reason' }, '#warn');
  const note = noteOf(text(form, 'note'), MAX_WARNING_NOTE);
  if (!note) return back(orgId, { error: 'warning_note' }, '#warn');
  const { error } = await api.POST('/admin/network/parties/{orgId}/warnings', {
    params: { path: { orgId } },
    body: { reason, note },
  });
  if (error) back(orgId, { error: networkError(errorCode(error)) }, '#warn');
  back(orgId, { notice: 'warning_issued' }, '#warnings');
}

/**
 * Leave one record out of one scorecard indicator, with a reason and a note (vendor-scorecards.md
 * V4). core-api checks the indicator counts the record now, audits it, and may hold it for a
 * policy's approver (APPROVAL_OPENED).
 */
export async function excludeRecord(form: FormData) {
  const { orgId, api } = await context(form, '#scorecard');
  const indicator = text(form, 'indicator');
  const reason = text(form, 'reason');
  const record = RECORD.exec(text(form, 'record'));
  const kind = record?.[1] ?? '';
  if (!isIndicator(indicator) || !isExclusionReason(reason) || !record || !isRecordKind(kind)) {
    return back(orgId, { error: 'scorecard_form' }, '#scorecard');
  }
  const note = exclusionNoteOf(text(form, 'note'));
  if (!note) return back(orgId, { error: 'scorecard_note' }, '#scorecard');
  const { error } = await api.POST('/admin/network/parties/{orgId}/scorecard/exclusions', {
    params: { path: { orgId } },
    body: { indicator, recordKind: kind, recordId: record[2]!, reason, note },
  });
  if (error) back(orgId, { error: scorecardError(errorCode(error)) }, '#scorecard');
  back(orgId, { notice: 'scorecard_excluded' }, '#scorecard');
}

/** The record counts again, with a note (V4). */
export async function revokeExclusion(form: FormData) {
  const { orgId, api } = await context(form, '#scorecard');
  const exclusionId = text(form, 'exclusionId');
  if (!EXCLUSION_ID.test(exclusionId)) return back(orgId, { error: 'form' }, '#scorecard');
  const note = exclusionNoteOf(text(form, 'note'));
  if (!note) return back(orgId, { error: 'scorecard_note' }, '#scorecard');
  const { error } = await api.POST(
    '/admin/network/parties/{orgId}/scorecard/exclusions/{exclusionId}/revoke',
    { params: { path: { orgId, exclusionId } }, body: { note } },
  );
  if (error) back(orgId, { error: scorecardError(errorCode(error)) }, '#scorecard');
  back(orgId, { notice: 'scorecard_revoked' }, '#scorecard');
}

/** A month that is over computed again; unchanged figures keep its snapshot (V5). */
export async function recomputeSnapshot(form: FormData) {
  const { orgId, api } = await context(form, '#scorecard');
  const period = periodOf(text(form, 'period'));
  if (!period) return back(orgId, { error: 'scorecard_period' }, '#scorecard');
  const { data, error } = await api.POST('/admin/network/parties/{orgId}/scorecard/snapshots', {
    params: { path: { orgId } },
    body: { period },
  });
  if (error || !data) back(orgId, { error: scorecardError(errorCode(error)) }, '#scorecard');
  redirect(
    `${withQuery(`/queues/network/${orgId}`, {
      period,
      notice: data!.changed ? 'scorecard_recomputed' : 'scorecard_unchanged',
    })}#scorecard`,
  );
}
