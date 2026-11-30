// The forms for Ops' decisions on a party: one decision of those the state machine allows now, the
// review of an adverse check, and a warning. Each has its own anchor so a refusal comes back to it.
// In the admin's look (TF-UI-30): kit cards and fields, the choices as native radios.
import { CHECK, CHECK_BOX, FIELDSET, Facts, LEGEND, STEP_FORM } from '../../../../../components/ds';
import { Button, Card, Select, TextArea } from '../../../../../components/kit';
import { rupees } from '../../../../../lib/money';
import {
  DECISION,
  MAX_OVERRIDE_REASON,
  WARNING_REASON,
  type Decision,
  type ScopedCheck,
} from '../../../../../lib/network';
import { changeTradeTier, decideParty, issueWarning, reviewCheck, reviewLicence } from './actions';

const REASON_OPTIONS = Object.entries(WARNING_REASON).map(([value, label]) => ({ value, label }));

/** A review form under the record it reviews, set off by a rule. */
// i18n-ignore: class names
const RESOLVE = 'border-border flex scroll-mt-6 flex-col items-start gap-3 border-t pt-4';

function Note({ label, max }: { label: string; max: number }) {
  return (
    <TextArea
      label={label}
      name="note"
      required
      minLength={3}
      maxLength={max}
      rows={3}
      fieldClassName="w-full"
    />
  );
}

/** Radios with their words beside them, under a legend. */
function Choice({
  legend,
  name,
  options,
}: {
  legend: string;
  name: string;
  options: readonly { value: string; label: string }[];
}) {
  return (
    <fieldset className={`${FIELDSET} w-full`}>
      <legend className={LEGEND}>{legend}</legend>
      {options.map((option, i) => (
        <label key={option.value} className={CHECK}>
          <input
            type="radio"
            name={name}
            value={option.value}
            required={i === 0}
            className={CHECK_BOX}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

const tierOptions = (tiers: readonly string[]) => [
  { value: 'none', label: 'None: list prices' },
  ...tiers.map((t) => ({ value: t, label: t })),
];

/**
 * An approval of a party whose PAN name does not match takes an override reason (network.md §3);
 * a trade buyer's may take its tier (trade-accounts.md T2).
 */
export function DecisionForm({
  orgId,
  decisions,
  panNameMismatch,
  tiers,
  tier = null,
}: {
  orgId: string;
  decisions: Decision[];
  panNameMismatch: boolean;
  /** Pricing's tiers, offered on approval to a trade buyer; undefined for other kinds. */
  tiers?: readonly string[] | undefined;
  /** The trade buyer's tier now, chosen by default (a re-approval keeps it unless changed). */
  tier?: string | null;
}) {
  return (
    <Card
      id="decide"
      className="scroll-mt-6"
      title="Decide"
      description="Recorded with your name and the note."
    >
      <form action={decideParty} className={STEP_FORM}>
        <input type="hidden" name="orgId" value={orgId} />
        <fieldset className={`${FIELDSET} w-full`}>
          <legend className={LEGEND}>Decision</legend>
          {decisions.map((d) => (
            <label key={d} className={CHECK}>
              <input type="radio" name="decision" value={d} required className={CHECK_BOX} />
              <span>
                {DECISION[d].label}: {DECISION[d].hint}
              </span>
            </label>
          ))}
        </fieldset>
        <Note label="Note for the record" max={1000} />
        {panNameMismatch && decisions.includes('approve') && (
          <TextArea
            label="To approve although the PAN’s name does not match: why (recorded)"
            name="panNameOverride"
            minLength={10}
            maxLength={MAX_OVERRIDE_REASON}
            rows={2}
            fieldClassName="w-full"
          />
        )}
        {tiers && decisions.includes('approve') && (
          <Select
            label="Trade tier on approval"
            name="tradeTier"
            options={tierOptions(tiers)}
            defaultValue={tier ?? 'none'}
            fieldClassName="w-full"
          />
        )}
        <Button type="submit">Record decision</Button>
      </form>
    </Card>
  );
}

/** A trade buyer's or vendor's tier and its last 90 days of purchases (trade-accounts.md Q2). */
export function TradeTierCard({
  orgId,
  tier,
  tiers,
  spendPaise,
  note,
  canChange,
}: {
  orgId: string;
  tier: string | null;
  tiers: readonly string[];
  spendPaise: string | null;
  /** Why the tier was given or taken away. */
  note: string | null;
  /** Verified, and the staff member manages the network. */
  canChange: boolean;
}) {
  return (
    <Card
      id="tier"
      className="scroll-mt-6"
      title="Trade tier"
      description="Pricing holds each tier’s discount, which the sellers fund."
    >
      <Facts
        items={[
          { key: 'tier', label: 'Tier', value: tier ?? 'None: list prices' },
          {
            key: 'spend',
            label: 'Bought in the last 90 days',
            value: spendPaise === null ? '—' : rupees(spendPaise),
          },
          ...(note ? [{ key: 'why', label: 'Why', value: note }] : []),
        ]}
      />
      {canChange && (
        <form action={changeTradeTier} className={RESOLVE}>
          <input type="hidden" name="orgId" value={orgId} />
          <Select
            label="New tier"
            name="tier"
            options={tierOptions(tiers)}
            defaultValue={tier ?? 'none'}
            fieldClassName="w-full sm:w-72"
          />
          <Note label="Why (recorded)" max={1000} />
          <Button type="submit" variant="secondary">
            Change tier
          </Button>
        </form>
      )}
    </Card>
  );
}

export function WarningForm({ orgId }: { orgId: string }) {
  return (
    <Card
      id="warn"
      className="scroll-mt-6"
      title="Issue a warning"
      description="Kept on Ops’ record of the party; the party is not told yet."
    >
      <form action={issueWarning} className={STEP_FORM}>
        <input type="hidden" name="orgId" value={orgId} />
        <Select
          label="Reason"
          name="reason"
          options={REASON_OPTIONS}
          placeholder="Choose a reason"
          required
          fieldClassName="w-full"
        />
        <Note label="What happened (you may name the job)" max={500} />
        <Button type="submit" variant="secondary">
          Record warning
        </Button>
      </form>
    </Card>
  );
}

/**
 * Clear or uphold an adverse finding; clearing lets Ops verify or reinstate a vendor, or lets a
 * team member be put on its sites (R2-30).
 */
export function CheckReviewForm({ orgId, check }: { orgId: string; check: ScopedCheck }) {
  const who = check.scope === 'member' ? 'team member' : 'vendor';
  return (
    <form action={reviewCheck} className={RESOLVE}>
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="checkId" value={check.id} />
      <Choice
        legend="Review of this finding"
        name="outcome"
        options={[
          { value: 'cleared', label: `Clear: it does not stop the ${who} working` },
          { value: 'upheld', label: `Uphold: it keeps blocking the ${who}` },
        ]}
      />
      <Note label="Note (seen only by network managers)" max={1000} />
      <Button type="submit">Record review</Button>
    </form>
  );
}

/** TC-06 (service-licences.md SL6): verify a submitted licence, or reject it with a reason. */
export function LicenceReviewForm({ orgId, licenceId }: { orgId: string; licenceId: string }) {
  return (
    <form action={reviewLicence} className={RESOLVE}>
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="licenceId" value={licenceId} />
      <Choice
        legend="Review of this licence"
        name="decision"
        options={[
          { value: 'verify', label: 'Verify: the copy and the registrar’s record match' },
          { value: 'reject', label: 'Reject: say why below' },
        ]}
      />
      <TextArea
        label="Note (shown to the business; needed to reject)"
        name="note"
        minLength={3}
        maxLength={500}
        rows={2}
        fieldClassName="w-full"
      />
      <Button type="submit">Record review</Button>
    </form>
  );
}
