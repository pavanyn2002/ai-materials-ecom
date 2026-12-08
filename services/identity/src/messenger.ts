// How Identity's messages reach people: OTP codes and organisation invitations. Production sends
// through Communications (R0-07); local development prints them; tests keep them in memory.
import type { ContactKind } from './contact';

export interface OtpMessage {
  kind: ContactKind;
  /** Normalised phone (E.164) or email. */
  to: string;
  code: string;
  purpose: 'login' | 'verify_identity' | 'step_up';
}

export interface InviteMessage {
  kind: ContactKind;
  to: string;
  orgName: string;
  /** The organisation's kind, which decides the app the invitee accepts in. */
  orgKind: 'household' | 'vendor' | 'seller' | 'trade_buyer' | 'platform';
  role: string;
  inviterName: string | null;
  /** The invitation's life, `identity.invites.ttl_days` as Identity applied it. */
  days: number;
}

export interface Messenger {
  sendOtp(message: OtpMessage): Promise<void>;
  sendInvite(message: InviteMessage): Promise<void>;
}

/** Local development only; config refuses it in production. */
export function logMessenger(
  write: (line: string) => void = (line) => process.stdout.write(line),
): Messenger {
  return {
    async sendOtp({ kind, to, code, purpose }) {
      write(`[dev otp] ${purpose} code for ${kind} ${to}: ${code}\n`);
    },
    async sendInvite({ kind, to, orgName, role }) {
      write(`[dev invite] ${kind} ${to} invited to ${orgName} as ${role}\n`);
    },
  };
}

export interface MemoryMessenger extends Messenger {
  readonly sent: OtpMessage[];
  readonly invites: InviteMessage[];
  /** The last OTP message. */
  last(): OtpMessage | undefined;
  /** The next OTP send throws, as a provider outage would. */
  failNext(): void;
}

export function memoryMessenger(): MemoryMessenger {
  const sent: OtpMessage[] = [];
  const invites: InviteMessage[] = [];
  let failNext = false;
  return {
    sent,
    invites,
    last: () => sent.at(-1),
    failNext: () => {
      failNext = true;
    },
    async sendOtp(message) {
      if (failNext) {
        failNext = false;
        throw new Error('provider unavailable');
      }
      sent.push(message);
    },
    async sendInvite(message) {
      invites.push(message);
    },
  };
}
