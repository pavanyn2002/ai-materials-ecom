// The Income-tax Act 2025 everywhere (plan TC-02): the e-commerce TDS head's section, Act,
// return and certificate come from dated statutory rows, the 2025 Act's shipped from 1 April 2026
// and the 1961 Act's before, and a later row switches back; and the cash guard on receipts entered
// by hand (s.186, ex s.269ST): refused at and above ₹2 lakh per person per day, per transaction or
// per event, allowed below, off when switched off, with the scopes, limit and section as data.
import { AppError } from '@platform/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SETTING_DEFINITIONS } from '../src/app';
import {
  assertCashReceiptAllowed,
  CASH_SCOPES,
  cashLimitReached,
  cashReceiptRuleAt,
  ECOM_TDS,
  HEAD_ACT,
  HEAD_RETURN,
  headCitation,
  TDS_CERTIFICATE_FORM_LABEL,
  TDS_RETURN_FORM_LABEL,
  type CashReceiptRule,
  type CashScope,
} from '../src/modules/pricing';
import {
  overlayReader,
  type ActiveRow,
  type SettingDefinition,
  type SettingsReader,
} from '../src/modules/settings';
import { seededRows } from './seeded-rows';

const REGISTRY: ReadonlyMap<string, SettingDefinition> = new Map(
  SETTING_DEFINITIONS.map((d) => [d.key, d as SettingDefinition]),
);
const SEEDED = seededRows();
const readerOver = (extra: readonly ActiveRow[] = []): SettingsReader =>
  overlayReader(REGISTRY, (key) => SEEDED.filter((r) => r.key === key), extra);
const row = (key: string, value: unknown, from: string, scope = 'default'): ActiveRow => ({
  id: `cfv_${key}_${from}`,
  key,
  scope,
  value,
  validFrom: new Date(from),
});

const IN_1961 = new Date('2026-03-15T12:00:00+05:30');
const IN_2025 = new Date('2026-10-13T12:00:00+05:30');
const SWITCHED_BACK_FROM = '2027-01-01T00:00:00+05:30';
const AFTER_SWITCH = new Date('2027-02-15T12:00:00+05:30');

/** What statements and reports print for the e-commerce TDS head at `at`. */
function printed(reader: SettingsReader, at: Date) {
  const head = headCitation(reader, ECOM_TDS, at);
  return {
    section: head.section,
    act: head.act,
    returnCode: reader.at(HEAD_RETURN, at, `head:${ECOM_TDS}`),
    returnForm: reader.at(TDS_RETURN_FORM_LABEL, at),
    certificateForm: reader.at(TDS_CERTIFICATE_FORM_LABEL, at),
  };
}

describe('the TDS head as printed comes from the register (TC-02)', () => {
  it('ships the 2025 Act from 1 April 2026 and keeps the 1961 Act on earlier documents', () => {
    const reader = readerOver();
    expect(printed(reader, IN_2025)).toEqual({
      section: 's.393(1) Table Sl. 8(v) (ex 194-O)',
      act: 'Income-tax Act, 2025',
      returnCode: 'TDS_140',
      returnForm: 'Form 140',
      certificateForm: 'Form 131',
    });
    expect(printed(reader, IN_1961)).toEqual({
      section: '194-O',
      act: 'Income-tax Act, 1961',
      returnCode: 'TDS_26Q',
      returnForm: 'Form 26Q',
      certificateForm: 'Form 16A',
    });
  });

  it('prints whatever a later dated row says: the 1961 mapping switched back, or a corrected form', () => {
    const switchedBack = readerOver([
      row('tax.tds.ecommerce.section_label', '194-O', SWITCHED_BACK_FROM),
      row(HEAD_ACT.key, 'Income-tax Act, 1961', SWITCHED_BACK_FROM, `head:${ECOM_TDS}`),
      row(HEAD_RETURN.key, 'TDS_26Q', SWITCHED_BACK_FROM, `head:${ECOM_TDS}`),
      row(TDS_RETURN_FORM_LABEL.key, 'Form 26Q', SWITCHED_BACK_FROM),
      row(TDS_CERTIFICATE_FORM_LABEL.key, 'Form 16A', SWITCHED_BACK_FROM),
    ]);
    expect(printed(switchedBack, IN_2025).returnForm).toBe('Form 140');
    expect(printed(switchedBack, AFTER_SWITCH)).toEqual(printed(readerOver(), IN_1961));
    const corrected = readerOver([
      row(TDS_CERTIFICATE_FORM_LABEL.key, 'Form 131A', SWITCHED_BACK_FROM),
    ]);
    expect(printed(corrected, AFTER_SWITCH).certificateForm).toBe('Form 131A');
  });

  it('says CA to confirm on every value it adds, and keeps them statutory, dated and two-person', () => {
    const added = SETTING_DEFINITIONS.filter(
      (d) =>
        d.key.startsWith('tax.cash_receipts.') ||
        d.key.endsWith('_form_label') ||
        d.key === 'tax.tds.ecommerce.section_label',
    );
    expect(added.map((d) => d.key).sort()).toEqual([
      'tax.cash_receipts.enabled',
      'tax.cash_receipts.limit_paise',
      'tax.cash_receipts.scopes',
      'tax.cash_receipts.section_label',
      'tax.tds.ecommerce.certificate_form_label',
      'tax.tds.ecommerce.return_form_label',
      'tax.tds.ecommerce.section_label',
    ]);
    for (const d of added) {
      expect([d.key, d.kind, d.timing, d.approval, d.public]).toEqual([
        d.key,
        'statutory',
        'dated',
        'two',
        true,
      ]);
      expect(d.help, d.key).toMatch(/CA to confirm\.$/);
    }
  });
});

const SHIPPED: CashReceiptRule = {
  enabled: true,
  limitPaise: 20_000_000n,
  scopes: CASH_SCOPES,
  section: 's.186 (ex 269ST)',
};
const cash = (amountPaise: bigint, day = 0n, transaction = 0n, event = 0n) => ({
  amountPaise,
  sameDayPaise: day,
  sameTransactionPaise: transaction,
  sameEventPaise: event,
});

describe('the cash guard (s.186, ex s.269ST)', () => {
  it('reads the shipped rule: on, ₹2 lakh, every scope, the section of the Act in force', () => {
    expect(cashReceiptRuleAt(readerOver(), IN_2025)).toEqual(SHIPPED);
    expect(cashReceiptRuleAt(readerOver(), IN_1961).section).toBe('269ST');
  });

  it('refuses at and above the limit in each scope, and allows a paisa below', () => {
    const limit = SHIPPED.limitPaise;
    expect(cashLimitReached(SHIPPED, cash(limit))).toBe('day');
    expect(cashLimitReached(SHIPPED, cash(limit + 1n))).toBe('day');
    expect(cashLimitReached(SHIPPED, cash(limit - 1n))).toBeNull();
    expect(cashLimitReached(SHIPPED, cash(1n, limit - 1n))).toBe('day');
    expect(cashLimitReached(SHIPPED, cash(1n, 0n, limit - 1n))).toBe('transaction');
    expect(cashLimitReached(SHIPPED, cash(1n, 0n, 0n, limit - 1n))).toBe('event');
    expect(cashLimitReached(SHIPPED, cash(1n, limit - 2n, limit - 2n, limit - 2n))).toBeNull();
  });

  it('checks only the scopes in force, and nothing when switched off', () => {
    const daysOnly = { ...SHIPPED, scopes: ['day'] as const };
    expect(cashLimitReached(daysOnly, cash(1n, 0n, SHIPPED.limitPaise))).toBeNull();
    expect(cashLimitReached(daysOnly, cash(1n, SHIPPED.limitPaise))).toBe('day');
    expect(cashLimitReached({ ...SHIPPED, scopes: [] }, cash(SHIPPED.limitPaise * 10n))).toBeNull();
    expect(cashLimitReached({ ...SHIPPED, enabled: false }, cash(SHIPPED.limitPaise))).toBeNull();
  });

  it('refuses through the register with the scope, the limit and the section, and follows its rows', () => {
    const refusedWith = (
      reader: SettingsReader,
      at: Date,
      amount: bigint,
    ): Record<string, unknown> | null => {
      try {
        assertCashReceiptAllowed(reader, at, cash(amount));
        return null;
      } catch (e) {
        expect(e).toBeInstanceOf(AppError);
        const error = e as AppError;
        return { code: error.code, status: error.status, message: error.message, ...error.details };
      }
    };
    expect(refusedWith(readerOver(), IN_2025, 20_000_000n)).toEqual({
      code: 'CASH_RECEIPT_LIMIT',
      status: 422,
      message:
        'Cash of ₹2,00,000 or more from one person in a day cannot be taken (s.186 (ex 269ST)); take it by bank transfer, UPI or an account-payee cheque.',
      scope: 'day',
      limitPaise: '20000000',
      section: 's.186 (ex 269ST)',
    });
    expect(refusedWith(readerOver(), IN_1961, 20_000_000n)?.section).toBe('269ST');
    expect(refusedWith(readerOver(), IN_2025, 19_999_999n)).toBeNull();
    // Off from a date: cash of any amount is taken from then on.
    const off = readerOver([row('tax.cash_receipts.enabled', false, SWITCHED_BACK_FROM)]);
    expect(refusedWith(off, IN_2025, 20_000_000n)?.code).toBe('CASH_RECEIPT_LIMIT');
    expect(refusedWith(off, AFTER_SWITCH, 50_000_000n)).toBeNull();
    // A lower limit and fewer scopes from a date.
    const lower = readerOver([
      row('tax.cash_receipts.limit_paise', 10_000_000, SWITCHED_BACK_FROM),
      row('tax.cash_receipts.scopes', ['transaction'], SWITCHED_BACK_FROM),
    ]);
    expect(refusedWith(lower, AFTER_SWITCH, 10_000_000n)).toMatchObject({
      scope: 'transaction',
      limitPaise: '10000000',
    });
  });

  it('never lets one person’s cash in a day reach the limit, however it is split (property)', () => {
    const scope: CashScope = 'day';
    const rule = { ...SHIPPED, scopes: [scope] };
    fc.assert(
      fc.property(
        fc.array(fc.bigInt({ min: 1n, max: 30_000_000n }), { minLength: 1, maxLength: 30 }),
        (amounts) => {
          let taken = 0n;
          for (const amount of amounts) {
            const refused = cashLimitReached(rule, cash(amount, taken)) !== null;
            // Refused exactly when this receipt brings the day to the limit or past it.
            expect(refused).toBe(taken + amount >= rule.limitPaise);
            if (!refused) taken += amount;
          }
          expect(taken < rule.limitPaise).toBe(true);
        },
      ),
    );
  });
});
