// What a worker's payout details may be and how they are shown (wage-payouts.md W2). Pure.
import type { WageBeneficiaryDetails } from './provider';

/** A UPI id: a handle and a provider, as NPCI allows. */
export const VPA = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/;
/** An Indian bank account number: 9 to 18 digits. */
export const ACCOUNT_NUMBER = /^\d{9,18}$/;
/** An IFSC: four letters, a zero, six letters or digits. */
export const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/**
 * W2: the account's last four digits, or the UPI id's first two characters and its provider;
 * never more of the number than four characters.
 */
export function maskDetails(details: WageBeneficiaryDetails): string {
  if (details.method === 'bank') return `••••${details.accountNumber.slice(-4)}`;
  const [handle = '', provider = ''] = details.vpa.split('@');
  return `${handle.slice(0, 2)}••••@${provider}`;
}
