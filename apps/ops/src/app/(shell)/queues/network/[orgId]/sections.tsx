// A party's facts as Ops read them: the application (never the full PAN), eligibility in words,
// background checks (findings only when core-api sends them, which it does only for
// network:manage, network I6) and warnings newest first. In the admin's look (TF-UI-30): kit
// cards, each record's facts a `Facts` list, records in a card one under the other with a rule.
import { stateName } from '@platform/contracts/gst-states';
import type { ReactNode } from 'react';
import { CODE, Facts, Muted, ROW_LINK } from '../../../../../components/ds';
import { Badge, Card } from '../../../../../components/kit';
import { NameOrId } from '../../../../../components/person';
import { moment } from '../../../../../lib/orders';
import type { Names } from '../../../../../lib/people';
import {
  awaitingReview,
  BUSINESS_TYPE_LABEL,
  CHECK_STATUS,
  ineligibleReason,
  newestFirst,
  PROFESSION_LABEL,
  WARNING_REASON,
  LICENCE_STATUS,
  type ScopedCheck,
  type OpsLicence,
  type OpsLicencesMissing,
  type OpsParty,
  type OpsWarning,
} from '../../../../../lib/network';
import { statusWords } from '../../../../../lib/search';
import { CheckReviewForm, LicenceReviewForm } from './forms';

type Fact = { key: string; label: ReactNode; value: ReactNode };

/** A fact only when its condition holds. */
const when = (condition: unknown, ...facts: Fact[]): Fact[] => (condition ? facts : []);

const yesNo = (verified: boolean) => (
  <Badge tone={verified ? 'success' : 'warning'}>{verified ? 'Verified' : 'Not verified'}</Badge>
);

const list = (values: readonly string[]) => (values.length > 0 ? values.join(', ') : '—');

/** A short line of marks and words that wraps on a phone. */
// i18n-ignore: class names
const INLINE = 'inline-flex flex-wrap items-center gap-x-2 gap-y-1';

/** Records one under the other in a card, a rule between them. */
// i18n-ignore: class names
const RECORDS = 'divide-border flex flex-col divide-y';
// i18n-ignore: class names
const RECORD = 'flex flex-col gap-4 py-5 first:pt-0 last:pb-0';

/** Short lines one under the other. */
// i18n-ignore: class names
const LINES = 'text-ink flex flex-col gap-3 text-sm';

export function ApplicationFacts({ party }: { party: OpsParty }) {
  const address = party.registeredAddress;
  return (
    <Facts
      items={[
        { key: 'type', label: 'Business type', value: BUSINESS_TYPE_LABEL[party.businessType] },
        {
          key: 'pan',
          label: 'PAN',
          value: (
            <span className={INLINE}>
              <code className={CODE}>••••••{party.panLast4}</code> {yesNo(party.panVerified)}
              {party.panNameMatch === false && <Badge tone="danger">Name does not match</Badge>}
            </span>
          ),
        },
        {
          key: 'gst',
          label: 'GST',
          value: party.gstin ? (
            <span className={INLINE}>
              <code className={CODE}>{party.gstin}</code> {yesNo(party.gstinVerified)}
              {party.gstStateCode && <span>· state {party.gstStateCode}</span>}
            </span>
          ) : (
            <>
              Unregistered · turnover declared for{' '}
              {party.turnoverDeclaredFy ? `FY ${party.turnoverDeclaredFy}` : 'no year yet'}
            </>
          ),
        },
        {
          key: 'address',
          label: 'Registered address',
          value: address
            ? [address.line1, address.line2, `${address.city}, ${address.state} ${address.pincode}`]
                .filter(Boolean)
                .join(', ')
            : '—',
        },
        ...when(party.profession, {
          key: 'profession',
          label: 'What it does',
          value: party.profession ? PROFESSION_LABEL[party.profession] : null,
        }),
        ...when(
          party.kind === 'vendor',
          { key: 'trades', label: 'Trades', value: list(party.trades) },
          { key: 'pincodes', label: 'Service pincodes', value: list(party.servicePincodes) },
          { key: 'jobs', label: 'Jobs at once', value: party.maxConcurrentJobs ?? '—' },
          {
            key: 'materials',
            label: 'Supplies materials',
            value: party.suppliesMaterials ? 'Yes' : 'No',
          },
        ),
        ...when(party.kind !== 'trade_buyer', {
          key: 'payout',
          label: 'Payout account',
          value: (
            <>
              {statusWords(party.payoutStatus)}
              {party.bankLast4 && <> · bank account ending {party.bankLast4}</>}
            </>
          ),
        }),
        ...when(party.statusNote, {
          key: 'status-note',
          label: 'Last decision’s note',
          value: party.statusNote,
        }),
        {
          key: 'verified',
          label: 'Verified',
          value: party.verifiedAt ? moment(party.verifiedAt) : 'Not yet',
        },
        { key: 'updated', label: 'Last change', value: moment(party.updatedAt) },
      ]}
    />
  );
}

export function EligibilityCard({
  eligibility,
}: {
  eligibility: { eligible: boolean; reasons: string[] };
}) {
  return (
    <Card title="Eligibility" description="Whether the party may get work now, and what stops it.">
      {eligibility.eligible ? (
        <p className={`${INLINE} text-sm text-ink`}>
          <Badge tone="success">Eligible</Badge> Nothing stops this party getting work.
        </p>
      ) : (
        <ul className={LINES}>
          {eligibility.reasons.map((r) => (
            <li key={r}>{ineligibleReason(r)}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function CheckFacts({ check, names }: { check: ScopedCheck; names: Names | undefined }) {
  const status = CHECK_STATUS[check.status];
  const member = check.scope === 'member';
  return (
    <Facts
      items={[
        {
          key: 'about',
          label: 'About',
          value: member ? (
            <>
              Team member{' '}
              {check.memberUserId ? (
                <NameOrId id={check.memberUserId} name={names?.get(check.memberUserId)} />
              ) : null}
            </>
          ) : (
            'The business'
          ),
        },
        ...when(member, {
          key: 'bound',
          label: 'ID bound to the phone',
          value: check.subjectBoundAt ? moment(check.subjectBoundAt) : 'Not bound',
        }),
        {
          key: 'state',
          label: 'State',
          value: (
            <span className={INLINE}>
              <Badge tone={status.tone}>{status.label}</Badge>
              {awaitingReview(check) && <Badge tone="warning">Review due</Badge>}
            </span>
          ),
        },
        {
          key: 'consent',
          label: 'Consent given',
          value: `${moment(check.consentedAt)} (notice ${check.noticeVersion})`,
        },
        {
          key: 'completed',
          label: 'Completed',
          value: check.completedAt ? moment(check.completedAt) : 'Not yet',
        },
        {
          key: 'valid',
          label: 'Valid until',
          value: check.validUntil ? moment(check.validUntil) : '—',
        },
        ...when(check.reviewOutcome, {
          key: 'review',
          label: 'Ops review',
          value: (
            <>
              {check.reviewOutcome === 'cleared' ? 'Cleared' : 'Upheld'}
              {check.reviewedAt && <> on {moment(check.reviewedAt)}</>}
            </>
          ),
        }),
        ...when(check.findings !== null, {
          key: 'findings',
          label: 'Findings',
          value: <span className="whitespace-pre-wrap">{check.findings}</span>,
        }),
        ...when(check.reviewNote !== null, {
          key: 'review-note',
          label: 'Review note',
          value: check.reviewNote,
        }),
      ]}
    />
  );
}

export function ChecksCard({
  orgId,
  checks,
  canManage,
  names,
}: {
  orgId: string;
  checks: ScopedCheck[];
  canManage: boolean;
  /** People by user id, where the viewer may read names; else the ids show. */
  names?: Names;
}) {
  return (
    <Card
      id="checks"
      className="scroll-mt-6"
      title="Background checks"
      description={
        canManage
          ? 'The business’s, then each team member’s, newest first. Findings are sensitive: never copy them into notes elsewhere.'
          : 'The business’s, then each team member’s, newest first. Findings show only to staff who may decide.'
      }
    >
      {checks.length === 0 ? (
        <Muted>No background check yet.</Muted>
      ) : (
        <div className={RECORDS}>
          {checks.map((check) => (
            <div key={check.id} className={RECORD}>
              <CheckFacts check={check} names={names} />
              {canManage && awaitingReview(check) && (
                <CheckReviewForm orgId={orgId} check={check} />
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export function WarningsCard({
  warnings,
  names,
}: {
  warnings: OpsWarning[];
  /** Staff by user id, where the viewer may read names; else the ids show. */
  names?: Names;
}) {
  return (
    <Card
      id="warnings"
      className="scroll-mt-6"
      title="Warnings"
      description="Ops’ record, newest first."
    >
      {warnings.length === 0 ? (
        <Muted>No warnings.</Muted>
      ) : (
        <ul className={LINES}>
          {newestFirst(warnings).map((w) => (
            <li key={w.id} className="flex flex-col gap-1">
              <p>
                <strong>{WARNING_REASON[w.reason]}</strong> · {moment(w.createdAt)} ·{' '}
                <NameOrId id={w.createdBy} name={names?.get(w.createdBy)} />
              </p>
              <p className="break-words whitespace-pre-wrap">{w.note}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function LicenceFacts({ licence: l }: { licence: OpsLicence }) {
  const status = LICENCE_STATUS[l.status];
  return (
    <Facts
      items={[
        {
          key: 'kind',
          label: 'Kind',
          value: (
            <span className={INLINE}>
              <code className={CODE}>{l.kind}</code>{' '}
              <Badge tone={status.tone}>{status.label}</Badge>
            </span>
          ),
        },
        { key: 'number', label: 'Number', value: <code className={CODE}>{l.number}</code> },
        ...when(l.stateCode, {
          key: 'state',
          label: 'State',
          value: l.stateCode ? `${stateName(l.stateCode)} (${l.stateCode})` : null,
        }),
        { key: 'valid', label: 'Valid until', value: l.validUntil ?? '—' },
        {
          key: 'copy',
          label: 'Copy',
          value: l.mediaId ? (
            <a
              href={`/files/${l.mediaId}`}
              target="_blank"
              rel="noopener noreferrer"
              className={ROW_LINK}
            >
              Open the copy
            </a>
          ) : (
            'None sent'
          ),
        },
        ...when(l.reviewNote, { key: 'note', label: 'Our note', value: l.reviewNote }),
        { key: 'updated', label: 'Updated', value: moment(l.updatedAt) },
      ]}
    />
  );
}

/**
 * TC-06 (service-licences.md SL6, SL8): the licences the party sent, each with its review, and for
 * the services its trades do, the kinds it still lacks.
 */
export function LicencesCard({
  orgId,
  licences,
  missing,
  canManage,
}: {
  orgId: string;
  licences: OpsLicence[];
  missing: OpsLicencesMissing[];
  canManage: boolean;
}) {
  return (
    <Card
      id="licences"
      className="scroll-mt-6"
      title="Licences"
      description="Check each against its copy and the registrar’s own record (the state’s RERA, PSARA or licensing board) before verifying it."
    >
      {missing.length > 0 && (
        <ul className={LINES} aria-label="Still lacking">
          {missing.map((m) => (
            <li key={m.serviceCode}>
              <strong>{m.serviceName}</strong> lacks {m.kinds.join(', ')}
            </li>
          ))}
        </ul>
      )}
      {licences.length === 0 ? (
        <Muted>No licence sent.</Muted>
      ) : (
        <div className={RECORDS}>
          {licences.map((l) => (
            <div key={l.id} data-status={l.status} className={RECORD}>
              <LicenceFacts licence={l} />
              {canManage && l.status === 'submitted' && (
                <LicenceReviewForm orgId={orgId} licenceId={l.id} />
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
