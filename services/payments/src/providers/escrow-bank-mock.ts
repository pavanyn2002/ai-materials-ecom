// An in-memory escrow bank for local runs and tests (docs/design/bank-escrow.md §4): deterministic
// refs, HMAC-signed webhooks with a replay window, fault injection, and a statement that is the
// sum of what it booked, so a statement import of a clean day reconciles to zero breaks. Refused
// in production (config.ts).
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AppError } from '@platform/kernel';
import {
  EscrowEventSchema,
  isEscrowEvent,
  type EscrowBankProvider,
  type EscrowDepositDetails,
  type EscrowEvent,
  type EscrowLineKind,
  type EscrowPayee,
  type EscrowStatement,
  type EscrowStatementLine,
  type VerifiedEscrowWebhook,
} from './escrow-bank';
import { ProviderUnavailableError } from './types';

const REPLAY_WINDOW_MS = 5 * 60_000;
const IST_OFFSET_MS = 330 * 60_000;
export const ESCROW_MOCK_SIGNATURE_HEADER = 'x-escrow-signature';
export const ESCROW_MOCK_TIMESTAMP_HEADER = 'x-escrow-timestamp';

type Operation =
  | 'openProjectAccount'
  | 'openDeposit'
  | 'holdFunds'
  | 'instructRelease'
  | 'instructRefund'
  | 'fetchStatement';

const istDate = (at: Date) => new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

interface Instruction {
  kind: 'release' | 'refund';
  instructionId: string;
  /** A payout's id without `:retryN`, or the share's or refund's id. */
  subject: string;
  accountRef: string;
  holdRef: string;
  amountPaise: bigint;
  payee?: EscrowPayee;
  providerCreditRef?: string;
  state: 'instructed' | 'settled' | 'failed';
}

export class MockEscrowBank implements EscrowBankProvider {
  readonly name = 'escrow_mock';
  private sequence = 0;
  /** Differs per process, so refs never repeat across restarts of a long-lived local database. */
  private readonly run = randomBytes(3).toString('hex');
  private readonly failures = new Map<Operation, number>();
  /** Sub-accounts by project. */
  readonly accounts = new Map<
    string,
    { accountRef: string; customerRef: string; vendorRef: string }
  >();
  readonly deposits = new Map<
    string,
    { depositId: string; accountRef: string; amountPaise: bigint; closed: boolean }
  >();
  /** Liens by hold ref. */
  readonly liens = new Map<string, { providerHoldRef: string; amountPaise: bigint }>();
  readonly instructions = new Map<string, Instruction>();
  /** Every movement the bank booked, in order: its statement. */
  readonly booked: EscrowStatementLine[] = [];

  constructor(private readonly secret: string) {
    if (secret.length < 16)
      throw new Error('Escrow webhook secret must be at least 16 characters.');
  }

  /** The next `times` calls to `operation` fail as if the bank were down. */
  failNext(operation: Operation, times = 1): void {
    this.failures.set(operation, times);
  }

  private maybeFail(operation: Operation): void {
    const remaining = this.failures.get(operation) ?? 0;
    if (remaining > 0) {
      this.failures.set(operation, remaining - 1);
      throw new ProviderUnavailableError(operation);
    }
  }

  private nextRef(prefix: string): string {
    this.sequence += 1;
    return `${prefix}_escmock_${this.run}_${String(this.sequence).padStart(6, '0')}`;
  }

  /** Forgets everything, as a fresh sandbox (tests). */
  clear(): void {
    this.accounts.clear();
    this.deposits.clear();
    this.liens.clear();
    this.instructions.clear();
    this.booked.length = 0;
    this.failures.clear();
  }

  async openProjectAccount(input: { projectRef: string; customerRef: string; vendorRef: string }) {
    this.maybeFail('openProjectAccount');
    const known = this.accounts.get(input.projectRef);
    if (known) return { accountRef: known.accountRef };
    const accountRef = this.nextRef('esa');
    this.accounts.set(input.projectRef, { ...input, accountRef });
    return { accountRef };
  }

  async openDeposit(input: {
    accountRef: string;
    depositId: string;
    amountPaise: bigint;
  }): Promise<EscrowDepositDetails> {
    this.maybeFail('openDeposit');
    let ref = [...this.deposits].find(([, d]) => d.depositId === input.depositId)?.[0];
    if (!ref) {
      ref = this.nextRef('esd');
      this.deposits.set(ref, {
        depositId: input.depositId,
        accountRef: input.accountRef,
        amountPaise: input.amountPaise,
        closed: false,
      });
    }
    const digits = String([...this.deposits.keys()].indexOf(ref) + 1).padStart(10, '0');
    return {
      providerDepositRef: ref,
      bankName: 'Mock Escrow Bank',
      beneficiaryName: 'Brand Escrow Trustee A/c (mock)',
      accountNumber: `5554440${digits}`,
      ifsc: 'MESC0000001',
      reference: `ESC${digits}`,
    };
  }

  async closeDeposit(providerDepositRef: string) {
    const known = this.deposits.get(providerDepositRef);
    if (known) this.deposits.set(providerDepositRef, { ...known, closed: true });
  }

  async holdFunds(input: { holdRef: string; amountPaise: bigint }) {
    this.maybeFail('holdFunds');
    const known = this.liens.get(input.holdRef);
    if (known) return { providerHoldRef: known.providerHoldRef };
    const providerHoldRef = this.nextRef('esh');
    this.liens.set(input.holdRef, { providerHoldRef, amountPaise: input.amountPaise });
    return { providerHoldRef };
  }

  private accountExists(accountRef: string): boolean {
    return [...this.accounts.values()].some((a) => a.accountRef === accountRef);
  }

  async instructRelease(input: {
    accountRef: string;
    holdRef: string;
    instructionId: string;
    amountPaise: bigint;
    payee: EscrowPayee;
  }) {
    this.maybeFail('instructRelease');
    if (!this.accountExists(input.accountRef)) {
      throw new AppError('PROVIDER_REJECTED', 502, 'No such escrow account.');
    }
    const subject = input.instructionId.split(':')[0]!;
    // One live instruction per payout, whatever the attempt key.
    const live = [...this.instructions].find(
      ([, i]) => i.kind === 'release' && i.subject === subject && i.state !== 'failed',
    );
    if (live) return { providerRef: live[0] };
    const providerRef = this.nextRef('esr');
    this.instructions.set(providerRef, {
      kind: 'release',
      instructionId: input.instructionId,
      subject,
      accountRef: input.accountRef,
      holdRef: input.holdRef,
      amountPaise: input.amountPaise,
      payee: input.payee,
      state: 'instructed',
    });
    return { providerRef };
  }

  async instructRefund(input: {
    accountRef: string;
    holdRef: string;
    instructionId: string;
    providerCreditRef: string;
    amountPaise: bigint;
  }) {
    this.maybeFail('instructRefund');
    const live = [...this.instructions].find(
      ([, i]) => i.kind === 'refund' && i.subject === input.instructionId,
    );
    if (live) return { providerRef: live[0] };
    const providerRef = this.nextRef('esf');
    this.instructions.set(providerRef, {
      kind: 'refund',
      instructionId: input.instructionId,
      subject: input.instructionId,
      accountRef: input.accountRef,
      holdRef: input.holdRef,
      amountPaise: input.amountPaise,
      providerCreditRef: input.providerCreditRef,
      state: 'instructed',
    });
    return { providerRef };
  }

  private book(line: EscrowStatementLine) {
    this.booked.push(line);
  }

  /** A movement the platform's books know nothing of, such as a bank charge (tests). */
  bookOther(line: Omit<EscrowStatementLine, 'kind'> & { kind?: EscrowLineKind }): void {
    this.book({ kind: 'other', ...line });
  }

  /** The customer's money reaches a deposit: the bank books it and sends the credit (tests). */
  credit(providerDepositRef: string, amountPaise: bigint, at: Date): EscrowEvent {
    const deposit = this.deposits.get(providerDepositRef);
    const providerCreditRef = this.nextRef('esc');
    this.book({
      providerRef: providerCreditRef,
      accountRef: deposit?.accountRef ?? 'unknown',
      direction: 'credit',
      kind: 'deposit',
      amountPaise,
      occurredAt: at,
    });
    return {
      type: 'escrow.deposit.credited',
      providerDepositRef,
      providerCreditRef,
      amountPaise: amountPaise.toString(),
      occurredAt: at.toISOString(),
    };
  }

  /** The bank pays an instruction out: booked, and its settled webhook (tests). */
  settle(providerRef: string, at: Date): EscrowEvent {
    const instruction = this.instructions.get(providerRef);
    if (!instruction) throw new Error(`No escrow instruction ${providerRef}.`);
    this.instructions.set(providerRef, { ...instruction, state: 'settled' });
    this.book({
      providerRef,
      accountRef: instruction.accountRef,
      direction: 'debit',
      kind: instruction.kind,
      amountPaise: instruction.amountPaise,
      occurredAt: at,
    });
    return instruction.kind === 'release'
      ? {
          type: 'escrow.release.settled',
          instructionId: instruction.instructionId,
          providerRef,
          occurredAt: at.toISOString(),
        }
      : {
          type: 'escrow.refund.processed',
          instructionId: instruction.instructionId,
          providerRef,
          occurredAt: at.toISOString(),
        };
  }

  /** The bank could not pay an instruction out; nothing is booked (tests). */
  fail(providerRef: string, failureCode: string): EscrowEvent {
    const instruction = this.instructions.get(providerRef);
    if (!instruction) throw new Error(`No escrow instruction ${providerRef}.`);
    this.instructions.set(providerRef, { ...instruction, state: 'failed' });
    return instruction.kind === 'release'
      ? {
          type: 'escrow.release.failed',
          instructionId: instruction.instructionId,
          providerRef,
          failureCode,
        }
      : {
          type: 'escrow.refund.failed',
          instructionId: instruction.instructionId,
          providerRef,
          failureCode,
        };
  }

  /** Instructions the bank holds that are not yet paid out, oldest first (tests settle them). */
  open(kind?: 'release' | 'refund'): [string, Instruction][] {
    return [...this.instructions].filter(
      ([, i]) => i.state === 'instructed' && (!kind || i.kind === kind),
    );
  }

  /** What the bank holds now: everything booked. */
  balancePaise(accountRef?: string): bigint {
    return this.booked
      .filter((l) => !accountRef || l.accountRef === accountRef)
      .reduce((sum, l) => sum + (l.direction === 'credit' ? l.amountPaise : -l.amountPaise), 0n);
  }

  async fetchStatement(date: string): Promise<EscrowStatement> {
    this.maybeFail('fetchStatement');
    const signed = (l: EscrowStatementLine) =>
      l.direction === 'credit' ? l.amountPaise : -l.amountPaise;
    const before = this.booked.filter((l) => istDate(l.occurredAt) < date);
    const lines = this.booked.filter((l) => istDate(l.occurredAt) === date);
    const opening = before.reduce((sum, l) => sum + signed(l), 0n);
    return {
      date,
      openingBalancePaise: opening,
      closingBalancePaise: lines.reduce((sum, l) => sum + signed(l), opening),
      lines: lines.map((l) => ({ ...l })),
    };
  }

  private sign(timestamp: string, body: string): string {
    return createHmac('sha256', this.secret).update(`${timestamp}.${body}`).digest('hex');
  }

  /** Builds a signed webhook the way the bank would send it. */
  webhook(
    event: EscrowEvent | { type: string },
    options: { eventId?: string; at: Date },
  ): { body: string; headers: Record<string, string> } {
    const body = JSON.stringify({
      id: options.eventId ?? this.nextRef('eve'),
      type: event.type,
      data: event,
    });
    const timestamp = String(options.at.getTime());
    return {
      body,
      headers: {
        'content-type': 'application/json',
        [ESCROW_MOCK_TIMESTAMP_HEADER]: timestamp,
        [ESCROW_MOCK_SIGNATURE_HEADER]: this.sign(timestamp, body),
      },
    };
  }

  verifyWebhook(
    rawBody: Buffer,
    headers: Record<string, unknown>,
    now: Date,
  ): VerifiedEscrowWebhook {
    const timestamp = headers[ESCROW_MOCK_TIMESTAMP_HEADER];
    const signature = headers[ESCROW_MOCK_SIGNATURE_HEADER];
    if (typeof timestamp !== 'string' || typeof signature !== 'string') {
      return { valid: false, reason: 'missing_signature' };
    }
    const body = rawBody.toString('utf8');
    const expected = Buffer.from(this.sign(timestamp, body), 'hex');
    const given = Buffer.from(signature, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return { valid: false, reason: 'bad_signature' };
    }
    if (Math.abs(now.getTime() - Number(timestamp)) > REPLAY_WINDOW_MS) {
      return { valid: false, reason: 'outside_replay_window' };
    }
    const payload = JSON.parse(body) as { id: string; type: string; data: { type: string } };
    if (!isEscrowEvent(payload.data)) {
      return { valid: true, eventId: payload.id, rawType: payload.type, event: null, payload };
    }
    // An escrow event that is not well formed (an amount that is not a positive whole number
    // of paise, a missing ref) is refused: the bank sends it again, nothing acts on it.
    const parsed = EscrowEventSchema.safeParse(payload.data);
    if (!parsed.success) return { valid: false, reason: 'malformed_event' };
    return { valid: true, eventId: payload.id, rawType: payload.type, event: parsed.data, payload };
  }
}
