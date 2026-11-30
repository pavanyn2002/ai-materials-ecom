// Verification providers (docs/design/network.md §6, plan T7): PAN and GSTIN lookups, and
// background checks. Real adapters arrive with procurement (D17); the mock is for local, CI and
// staging, and core-api refuses it in production (config.ts).
import type { IdType } from './id-types';

export interface BackgroundSubject {
  fullName: string;
  /** `YYYY-MM-DD`. Sent to the provider, never stored. */
  dateOfBirth: string;
  fatherName?: string | undefined;
  address: string;
  /** TC-04 (I1a): never a full Aadhaar number; an Aadhaar type carries it masked. */
  idType: IdType;
  idNumber: string;
}

export interface VerificationProvider {
  readonly name: string;
  verifyPan(pan: string, name: string): Promise<{ valid: boolean; nameMatch: boolean }>;
  verifyGstin(
    gstin: string,
  ): Promise<{ status: 'active' | 'inactive' | 'not_found'; stateCode: string | null }>;
  /**
   * Starts a check the subject consented to; the result arrives later (poll). A real adapter
   * runs the provider's own consent step with the person named before it checks them (I1, D17).
   * Given `phone` (a member's check, pro-team.md T4), that step goes to the phone and must confirm
   * its holder is the person named and holds the ID; otherwise it throws SubjectNotConfirmedError.
   */
  startBackgroundCheck(input: {
    checkId: string;
    subject: BackgroundSubject;
    consent: { noticeVersion: string; consentedAt: Date; phone?: string | undefined };
  }): Promise<{ providerRef: string }>;
  backgroundCheckResult(
    providerRef: string,
  ): Promise<{ status: 'pending' | 'clear' | 'adverse'; findings?: string | undefined }>;
}

/** The phone's holder is not the subject named, or does not hold the ID given (T4). */
export class SubjectNotConfirmedError extends Error {
  constructor(message = 'The subject did not confirm the check on their phone.') {
    super(message);
    this.name = 'SubjectNotConfirmedError';
  }
}

/** The provider could not be reached or refused for a transient reason; safe to retry. */
export class VerificationUnavailableError extends Error {
  constructor(message = 'The verification provider is unavailable.') {
    super(message);
    this.name = 'VerificationUnavailableError';
  }
}

/**
 * Deterministic and stateless, so results survive a restart (design §6): a PAN whose digits are
 * `0000` is invalid, and its name does not match when the name contains "mismatch"; a GSTIN on
 * such a PAN is not found, and on digits `9999` inactive; a background check is adverse when the
 * subject's name contains "adverse"; the consent step on a phone confirms an ID whose last four
 * digits are the phone's. Set `down` to fail.
 */
export function mockVerificationProvider(): VerificationProvider & { down: boolean } {
  const mock: VerificationProvider & { down: boolean } = {
    name: 'mock',
    down: false,
    async verifyPan(pan, name) {
      unavailable();
      return { valid: pan.slice(5, 9) !== '0000', nameMatch: !/mismatch/i.test(name) };
    },
    async verifyGstin(gstin) {
      unavailable();
      const digits = gstin.slice(7, 11); // the PAN's digits inside the GSTIN
      if (digits === '0000') return { status: 'not_found', stateCode: null };
      return { status: digits === '9999' ? 'inactive' : 'active', stateCode: gstin.slice(0, 2) };
    },
    async startBackgroundCheck({ checkId, subject, consent }) {
      unavailable();
      if (
        consent.phone &&
        consent.phone.slice(-4) !== subject.idNumber.replace(/\D/g, '').slice(-4)
      ) {
        throw new SubjectNotConfirmedError();
      }
      const outcome = /adverse/i.test(subject.fullName) ? 'adverse' : 'clear';
      return { providerRef: `mock_${outcome}_${checkId}` };
    },
    async backgroundCheckResult(providerRef) {
      unavailable();
      return providerRef.startsWith('mock_adverse_')
        ? { status: 'adverse', findings: 'Court record: a civil matter, 2019 (mock).' }
        : { status: 'clear' };
    },
  };
  function unavailable() {
    if (mock.down) throw new VerificationUnavailableError();
  }
  return mock;
}

/** No verification instance can take new work now: every call is an outage. */
export function unavailableVerification(): VerificationProvider {
  const down = async (): Promise<never> => {
    throw new VerificationUnavailableError();
  };
  return {
    name: 'none',
    verifyPan: down,
    verifyGstin: down,
    startBackgroundCheck: down,
    backgroundCheckResult: down,
  };
}
