// Tally's XML import format (docs/design/seller-api.md §6.1, §6.3): the envelope, vouchers and
// ledger entries. Every piece of data is escaped text (T2); amounts are rupees with two decimals,
// a debit negative with ISDEEMEDPOSITIVE Yes, as Tally writes them; dates are YYYYMMDD in IST.

export const VOUCHER_TYPES = ['Sales', 'Credit Note', 'Journal', 'Receipt'] as const;
export type VoucherType = (typeof VOUCHER_TYPES)[number];

/** One line of a voucher: positive paise is a debit, negative a credit. */
export interface VoucherEntry {
  ledger: string;
  amountPaise: bigint;
}

export interface Voucher {
  type: VoucherType;
  /** Our document's id, as Tally's REMOTEID. */
  remoteId: string;
  number: string;
  date: Date;
  /** The party ledger (Sales, Credit Note, Receipt); the credited ledger of a journal. */
  party: string;
  narration: string;
  entries: VoucherEntry[];
}

const IST_OFFSET_MS = 330 * 60_000;
const NARRATION_MAX = 200;
const FIELD_MAX = 100;

/** Characters XML 1.0 does not allow in a document. */
const FORBIDDEN = /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu;

/** T2: text safe inside an element or an attribute's quotes. */
export function escapeXml(value: string): string {
  return value
    .replace(FORBIDDEN, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const clip = (value: string, max: number) => [...value].slice(0, max).join('');

/** `YYYYMMDD` of the instant in IST. */
export function tallyDate(at: Date): string {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}${String(ist.getUTCMonth() + 1).padStart(2, '0')}${String(ist.getUTCDate()).padStart(2, '0')}`;
}

/** Paise as rupees with two decimals, `-` for negatives. */
export function rupees(paise: bigint): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  return `${negative ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** T1: a voucher balances when its debits equal its credits. */
export const balances = (voucher: Voucher): boolean =>
  voucher.entries.reduce((sum, e) => sum + e.amountPaise, 0n) === 0n;

const element = (name: string, value: string, max = FIELD_MAX) =>
  `<${name}>${escapeXml(clip(value, max))}</${name}>`;

function voucherXml(voucher: Voucher): string {
  const date = tallyDate(voucher.date);
  const entries = voucher.entries.map((entry) => {
    const debit = entry.amountPaise > 0n;
    return [
      '    <ALLLEDGERENTRIES.LIST>',
      `     ${element('LEDGERNAME', entry.ledger)}`,
      `     <ISDEEMEDPOSITIVE>${debit ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>`,
      ...(entry.ledger === voucher.party && voucher.type !== 'Journal'
        ? ['     <ISPARTYLEDGER>Yes</ISPARTYLEDGER>']
        : []),
      `     <AMOUNT>${rupees(-entry.amountPaise)}</AMOUNT>`,
      '    </ALLLEDGERENTRIES.LIST>',
    ].join('\n');
  });
  return [
    '  <TALLYMESSAGE xmlns:UDF="TallyUDF">',
    `   <VOUCHER REMOTEID="${escapeXml(voucher.remoteId)}" VCHTYPE="${voucher.type}" ACTION="Create" OBJVIEW="Accounting Voucher View">`,
    `    <DATE>${date}</DATE>`,
    `    <EFFECTIVEDATE>${date}</EFFECTIVEDATE>`,
    `    ${element('VOUCHERTYPENAME', voucher.type)}`,
    `    ${element('VOUCHERNUMBER', voucher.number)}`,
    `    ${element('REFERENCE', voucher.remoteId)}`,
    `    ${element('PARTYLEDGERNAME', voucher.party)}`,
    '    <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>',
    `    ${element('NARRATION', voucher.narration, NARRATION_MAX)}`,
    ...entries,
    '   </VOUCHER>',
    '  </TALLYMESSAGE>',
  ].join('\n');
}

/** The whole import file: Tally's envelope around the vouchers. */
export function tallyEnvelope(vouchers: readonly Voucher[], companyName: string | null): string {
  const unbalanced = vouchers.find((v) => !balances(v));
  if (unbalanced) throw new Error(`voucher ${unbalanced.remoteId} does not balance`);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE>',
    ' <HEADER>',
    '  <TALLYREQUEST>Import Data</TALLYREQUEST>',
    ' </HEADER>',
    ' <BODY>',
    '  <IMPORTDATA>',
    '   <REQUESTDESC>',
    '    <REPORTNAME>Vouchers</REPORTNAME>',
    ...(companyName
      ? [
          '    <STATICVARIABLES>',
          `     ${element('SVCURRENTCOMPANY', companyName)}`,
          '    </STATICVARIABLES>',
        ]
      : []),
    '   </REQUESTDESC>',
    '   <REQUESTDATA>',
    ...vouchers.map(voucherXml),
    '   </REQUESTDATA>',
    '  </IMPORTDATA>',
    ' </BODY>',
    '</ENVELOPE>',
    '',
  ].join('\n');
}
