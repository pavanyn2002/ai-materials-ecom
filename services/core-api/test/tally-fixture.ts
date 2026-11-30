// Checks a Tally import file against the committed fixture of what Tally's import accepts
// (test/fixtures/tally/tally-import-format.json; docs/design/seller-api.md §6.1, Q12): the
// envelope, voucher types and actions, the elements each voucher and entry needs, YYYYMMDD dates,
// amounts with two decimals signed as ISDEEMEDPOSITIVE says, ledger names Tally knows, GST
// ledgers carrying tax, and every voucher balancing (T1). Returns the problems found.
import { readFileSync } from 'node:fs';
import { childElements, parseXml, textOf, type XmlElement } from '../src/modules/sellerapi';

const FIXTURES = new URL('./fixtures/tally/', import.meta.url);

export interface TallyFormat {
  root: string;
  header: { path: string[]; value: string };
  reportName: { path: string[]; value: string };
  company: string[];
  messages: string[];
  voucherTypes: string[];
  voucherActions: string[];
  voucherRequired: string[];
  entryRequired: string[];
  datePattern: string;
  amountPattern: string;
  deemedPositive: Record<string, 'negative' | 'positive'>;
  maxNameLength: number;
  gstLedgers: string[];
  ledgers: string[];
}

export const tallyFormat = (): TallyFormat =>
  JSON.parse(readFileSync(new URL('tally-import-format.json', FIXTURES), 'utf8')) as TallyFormat;

export const fixtureText = (name: string): string => readFileSync(new URL(name, FIXTURES), 'utf8');

const walk = (element: XmlElement, path: readonly string[]): XmlElement[] =>
  path.reduce<XmlElement[]>(
    (found, name) => found.flatMap((e) => childElements(e, name)),
    [element],
  );

const paise = (amount: string) => {
  const negative = amount.startsWith('-');
  const [rupees, decimals] = amount.replace('-', '').split('.') as [string, string];
  const value = BigInt(rupees) * 100n + BigInt(decimals);
  return negative ? -value : value;
};

export interface VoucherSeen {
  type: string;
  number: string;
  date: string;
  remoteId: string;
  entries: { ledger: string; paise: bigint }[];
}

/** The problems with a file, and the vouchers read from it (debits positive). */
export function checkTallyImport(
  xml: string,
  format: TallyFormat,
  ledgers: readonly string[] = format.ledgers,
): { problems: string[]; vouchers: VoucherSeen[]; company: string | null } {
  const problems: string[] = [];
  const root = parseXml(xml);
  if (root.name !== format.root) problems.push(`root is ${root.name}`);
  const one = (path: string[]) => walk(root, path)[0];
  if (textOf(one(format.header.path)) !== format.header.value) problems.push('TALLYREQUEST');
  if (textOf(one(format.reportName.path)) !== format.reportName.value) problems.push('REPORTNAME');
  const companyElement = one(format.company);
  const date = new RegExp(format.datePattern);
  const amount = new RegExp(format.amountPattern);
  const known = new Set(ledgers);
  const gst = new Set(format.gstLedgers);
  const vouchers: VoucherSeen[] = [];
  const messages = walk(root, format.messages);
  if (messages.length === 0) problems.push('no TALLYMESSAGE');
  for (const message of messages) {
    for (const voucher of childElements(message, 'VOUCHER')) {
      const type = voucher.attributes['VCHTYPE'] ?? '';
      const at = `${type} ${textOf(childElements(voucher, 'VOUCHERNUMBER')[0])}`;
      if (!format.voucherTypes.includes(type)) problems.push(`${at}: type ${type}`);
      if (!format.voucherActions.includes(voucher.attributes['ACTION'] ?? '')) {
        problems.push(`${at}: action`);
      }
      for (const name of format.voucherRequired) {
        if (childElements(voucher, name).length === 0) problems.push(`${at}: no ${name}`);
      }
      const day = textOf(childElements(voucher, 'DATE')[0]);
      if (!date.test(day)) problems.push(`${at}: date ${day}`);
      if (textOf(childElements(voucher, 'VOUCHERTYPENAME')[0]) !== type) {
        problems.push(`${at}: VOUCHERTYPENAME differs from VCHTYPE`);
      }
      const party = textOf(childElements(voucher, 'PARTYLEDGERNAME')[0]);
      if (!known.has(party)) problems.push(`${at}: party ledger ${party}`);
      const entries: VoucherSeen['entries'] = [];
      for (const entry of childElements(voucher, 'ALLLEDGERENTRIES.LIST')) {
        for (const name of format.entryRequired) {
          if (childElements(entry, name).length === 0)
            problems.push(`${at}: entry without ${name}`);
        }
        const ledger = textOf(childElements(entry, 'LEDGERNAME')[0]);
        const deemed = textOf(childElements(entry, 'ISDEEMEDPOSITIVE')[0]);
        const raw = textOf(childElements(entry, 'AMOUNT')[0]);
        if (!known.has(ledger)) problems.push(`${at}: unknown ledger ${ledger}`);
        if (ledger.length > format.maxNameLength) problems.push(`${at}: long ledger name`);
        if (!amount.test(raw)) {
          problems.push(`${at}: amount ${raw}`);
          continue;
        }
        const value = paise(raw);
        const sign = format.deemedPositive[deemed];
        if (!sign) problems.push(`${at}: ISDEEMEDPOSITIVE ${deemed}`);
        else if ((sign === 'negative') !== value < 0n || value === 0n) {
          problems.push(`${at}: ${ledger} ${raw} with ISDEEMEDPOSITIVE ${deemed}`);
        }
        // Tally's sign: a debit is negative; the voucher read back with debits positive.
        entries.push({ ledger, paise: -value });
      }
      if (entries.length < 2) problems.push(`${at}: fewer than two entries`);
      const total = entries.reduce((s, e) => s + e.paise, 0n);
      if (total !== 0n) problems.push(`${at}: does not balance by ${total} paise`);
      const taxed = entries.filter((e) => gst.has(e.ledger));
      if (type === 'Sales' && taxed.length === 0) problems.push(`${at}: a sale without GST`);
      vouchers.push({
        type,
        number: textOf(childElements(voucher, 'VOUCHERNUMBER')[0]),
        date: day,
        remoteId: voucher.attributes['REMOTEID'] ?? '',
        entries,
      });
    }
  }
  return { problems, vouchers, company: companyElement ? textOf(companyElement) : null };
}
