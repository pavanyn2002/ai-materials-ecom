// E-invoicing, pure (docs/design/adaptability.md §4.4, R3-18): the INV-01 v1.1 payload for fixed
// documents (golden), an invoice read as a document (address, single service item, credit note),
// the data the IRP would refuse caught before it is sent, applicability per registration, date and
// kind (a consumer's invoice untouched), and the mock IRP's IRN, duplicates and 24-hour window.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  einvoiceApplies,
  einvoiceRulesOf,
  NO_EINVOICE,
  type EInvoiceRules,
} from '../src/einvoice/applicability';
import { einvoiceDocumentOf, partyFromText } from '../src/einvoice/document';
import { irnOf, MockEInvoiceProvider } from '../src/einvoice/mock';
import {
  buildInvPayload,
  EInvoiceDataError,
  irpDate,
  payloadFor,
  type EInvoiceDocument,
  type EInvoiceParty,
} from '../src/einvoice/payload';
import { EInvoiceRefusal } from '../src/einvoice/types';
import type { Invoice, InvoiceLine } from '../src/invoices/invoices';
import type { SettingValue } from '../src/settings';

const AT = new Date('2026-10-13T06:00:00.000Z');
const BRAND_GSTIN = '29AAAAA0000A1Z5';
const BUYER_GSTIN = '29ABCDE1234F1Z5';

const SELLER: EInvoiceParty = {
  gstin: BRAND_GSTIN,
  legalName: 'Brand Technologies Private Limited',
  addr1: '12 MG Road, Bengaluru, Karnataka',
  location: 'Bengaluru',
  pincode: '560001',
  stateCode: '29',
};

/** An invoice row as Payments keeps one: {Brand}'s commission to a registered vendor. */
function invoiceRow(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: 'inv_1',
    number: 'CM/2627/000001',
    kind: 'commission',
    issuerGstin: BRAND_GSTIN,
    issuerName: null,
    issuerAddress: null,
    issuerRef: null,
    platformIssuer: {
      entityName: 'Brand Technologies Private Limited',
      gstin: BRAND_GSTIN,
      address: '12 MG Road, Bengaluru 560001, Karnataka',
      pan: 'AAAAA0000A',
      cin: 'U00000KA2026PTC000000',
    },
    recipientKind: 'vendor',
    recipientRef: 'org_01M4T0000000000000000VEND1',
    recipientGstin: BUYER_GSTIN,
    recipientName: 'Sharma Interiors',
    recipientAddress: '4 Residency Road, Bengaluru 560025, Karnataka',
    providerName: null,
    placeOfSupply: '29',
    sacCode: '998599',
    description: 'Commission for marketplace facilitation',
    taxablePaise: 1_000_000n,
    cgstPaise: 90_000n,
    sgstPaise: 90_000n,
    igstPaise: 0n,
    levies: [],
    levyPaise: 0n,
    totalPaise: 1_180_000n,
    holdId: 'hld_1',
    entryId: 'jen_1',
    originalInvoiceId: null,
    requestKey: null,
    requestHash: null,
    issuedAt: AT,
    einvoiceStatus: 'pending',
    irn: null,
    irnAckNo: null,
    irnAckAt: null,
    signedQr: null,
    irnCancelledAt: null,
    ...overrides,
  };
}

const noCess = {
  CesRt: 0,
  CesAmt: 0,
  CesNonAdvlAmt: 0,
  StateCesRt: 0,
  StateCesAmt: 0,
  StateCesNonAdvlAmt: 0,
};

describe('the INV-01 v1.1 payload (golden)', () => {
  it('builds a commission invoice as one intra-state service item', () => {
    const payload = payloadFor('1.1', einvoiceDocumentOf({ invoice: invoiceRow(), lines: [] }));
    expect(payload).toEqual({
      Version: '1.1',
      TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', EcmGstin: null, IgstOnIntra: 'N' },
      DocDtls: { Typ: 'INV', No: 'CM/2627/000001', Dt: '13/10/2026' },
      SellerDtls: {
        Gstin: BRAND_GSTIN,
        LglNm: 'Brand Technologies Private Limited',
        Addr1: '12 MG Road, Bengaluru, Karnataka',
        Loc: 'Bengaluru',
        Pin: 560001,
        Stcd: '29',
      },
      BuyerDtls: {
        Gstin: BUYER_GSTIN,
        LglNm: 'Sharma Interiors',
        Addr1: '4 Residency Road, Bengaluru, Karnataka',
        Loc: 'Bengaluru',
        Pin: 560025,
        Stcd: '29',
        Pos: '29',
      },
      ItemList: [
        {
          SlNo: '1',
          PrdDesc: 'Commission for marketplace facilitation',
          IsServc: 'Y',
          HsnCd: '998599',
          UnitPrice: 10000,
          TotAmt: 10000,
          Discount: 0,
          AssAmt: 10000,
          GstRt: 18,
          IgstAmt: 0,
          CgstAmt: 900,
          SgstAmt: 900,
          ...noCess,
          OthChrg: 0,
          TotItemVal: 11800,
        },
      ],
      ValDtls: {
        AssVal: 10000,
        CgstVal: 900,
        SgstVal: 900,
        IgstVal: 0,
        CesVal: 0,
        StCesVal: 0,
        Discount: 0,
        OthChrg: 0,
        RndOffAmt: 0,
        TotInvVal: 11800,
      },
    });
    // The builder registry is the version's (§4.4: `buildInvPayload['1.1']`).
    expect(buildInvPayload['1.1']).toBeTypeOf('function');
  });

  it('builds goods and service lines across states, with a discount, a cess and a state cess', () => {
    const doc: EInvoiceDocument = {
      supplyType: 'B2B',
      reverseCharge: false,
      docType: 'INV',
      number: 'PF/2627/000007',
      // 01:30 IST on 14 October: the IRP's date is the IST day.
      issuedAt: new Date('2026-10-13T20:00:00.000Z'),
      seller: SELLER,
      buyer: {
        gstin: '27AAPFU0939F1ZV',
        legalName: 'Patil Traders',
        addr1: '7 FC Road, Pune',
        location: 'Pune',
        pincode: '411004',
        stateCode: '27',
      },
      placeOfSupply: '27',
      items: [
        {
          description: 'Cement OPC 53 grade',
          hsn: '25232930',
          isService: false,
          quantity: '2.5',
          unit: 'BAG',
          discountPaise: 5_000n,
          taxablePaise: 95_000n,
          gstRateBps: 2800,
          cgstPaise: 0n,
          sgstPaise: 0n,
          igstPaise: 26_600n,
          levies: [
            {
              code: 'COMP_CESS',
              returnColumn: 'cess',
              computation: 'ad_valorem_plus_specific',
              rateBps: 100,
              amountPaise: 1_950n,
              basePaise: 95_000n,
            },
          ],
        },
        {
          description: 'Delivery',
          hsn: '996812',
          isService: true,
          quantity: null,
          unit: null,
          discountPaise: 0n,
          taxablePaise: 20_000n,
          gstRateBps: 1800,
          cgstPaise: 0n,
          sgstPaise: 0n,
          igstPaise: 3_600n,
          levies: [
            {
              code: 'STATE_LEVY',
              returnColumn: 'state_cess',
              computation: 'ad_valorem',
              rateBps: 50,
              amountPaise: 100n,
              basePaise: 20_000n,
            },
          ],
        },
      ],
      totalPaise: 147_250n,
    };
    expect(buildInvPayload['1.1'](doc)).toEqual({
      Version: '1.1',
      TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', EcmGstin: null, IgstOnIntra: 'N' },
      DocDtls: { Typ: 'INV', No: 'PF/2627/000007', Dt: '14/10/2026' },
      SellerDtls: {
        Gstin: BRAND_GSTIN,
        LglNm: 'Brand Technologies Private Limited',
        Addr1: '12 MG Road, Bengaluru, Karnataka',
        Loc: 'Bengaluru',
        Pin: 560001,
        Stcd: '29',
      },
      BuyerDtls: {
        Gstin: '27AAPFU0939F1ZV',
        LglNm: 'Patil Traders',
        Addr1: '7 FC Road, Pune',
        Loc: 'Pune',
        Pin: 411004,
        Stcd: '27',
        Pos: '27',
      },
      ItemList: [
        {
          SlNo: '1',
          PrdDesc: 'Cement OPC 53 grade',
          IsServc: 'N',
          HsnCd: '25232930',
          Qty: 2.5,
          Unit: 'BAG',
          UnitPrice: 400,
          TotAmt: 1000,
          Discount: 50,
          AssAmt: 950,
          GstRt: 28,
          IgstAmt: 266,
          CgstAmt: 0,
          SgstAmt: 0,
          // 1% of ₹950 ad valorem, ₹10 specific (₹4 a bag).
          CesRt: 1,
          CesAmt: 9.5,
          CesNonAdvlAmt: 10,
          StateCesRt: 0,
          StateCesAmt: 0,
          StateCesNonAdvlAmt: 0,
          OthChrg: 0,
          TotItemVal: 1235.5,
        },
        {
          SlNo: '2',
          PrdDesc: 'Delivery',
          IsServc: 'Y',
          HsnCd: '996812',
          UnitPrice: 200,
          TotAmt: 200,
          Discount: 0,
          AssAmt: 200,
          GstRt: 18,
          IgstAmt: 36,
          CgstAmt: 0,
          SgstAmt: 0,
          CesRt: 0,
          CesAmt: 0,
          CesNonAdvlAmt: 0,
          StateCesRt: 0.5,
          StateCesAmt: 1,
          StateCesNonAdvlAmt: 0,
          OthChrg: 0,
          TotItemVal: 237,
        },
      ],
      ValDtls: {
        AssVal: 1150,
        CgstVal: 0,
        SgstVal: 0,
        IgstVal: 302,
        CesVal: 19.5,
        StCesVal: 1,
        Discount: 0,
        OthChrg: 0,
        RndOffAmt: 0,
        TotInvVal: 1472.5,
      },
    });
  });

  it('names the invoice a credit note credits', () => {
    const original = invoiceRow();
    const note = invoiceRow({
      id: 'inv_2',
      kind: 'credit_note',
      number: 'CN/2627/000001',
      originalInvoiceId: original.id,
      issuedAt: new Date('2026-10-20T06:00:00.000Z'),
    });
    const payload = payloadFor('1.1', einvoiceDocumentOf({ invoice: note, lines: [], original }));
    expect(payload.DocDtls).toEqual({ Typ: 'CRN', No: 'CN/2627/000001', Dt: '20/10/2026' });
    expect(payload.RefDtls).toEqual({
      PrecDocDtls: [{ InvNo: 'CM/2627/000001', InvDt: '13/10/2026' }],
    });
  });

  it('names the invoice a debit note raises, as DBN, and registers it at the mock IRP (FG-05)', async () => {
    const original = invoiceRow();
    const note = invoiceRow({
      id: 'inv_3',
      kind: 'debit_note',
      number: 'DN/2627/000001',
      originalInvoiceId: original.id,
      issuedAt: new Date('2026-10-21T06:00:00.000Z'),
    });
    const payload = payloadFor('1.1', einvoiceDocumentOf({ invoice: note, lines: [], original }));
    expect(payload.DocDtls).toEqual({ Typ: 'DBN', No: 'DN/2627/000001', Dt: '21/10/2026' });
    expect(payload.TranDtls).toMatchObject({ RegRev: 'N' });
    expect(payload.RefDtls).toEqual({
      PrecDocDtls: [{ InvNo: 'CM/2627/000001', InvDt: '13/10/2026' }],
    });
    const irp = new MockEInvoiceProvider('mock-irp-signing-key-for-tests', {
      now: () => new Date('2026-10-21T08:00:00.000Z'),
    });
    const registered = await irp.register(payload, { gstin: BRAND_GSTIN });
    expect(registered.irn).toBe(irnOf(BRAND_GSTIN, 'DBN', 'DN/2627/000001', '21/10/2026'));
    // A debit note is one of the kinds the platform's registration may list.
    const rules: EInvoiceRules = { applicableFrom: '2026-10-01', documentKinds: ['debit_note'] };
    expect(
      einvoiceApplies(rules, {
        kind: 'debit_note',
        issuerRef: null,
        recipientGstin: BUYER_GSTIN,
        issuedAt: AT,
      }),
    ).toBe(true);
  });

  it('takes a goods line as it is invoiced, and an export without IGST as EXPWOP', () => {
    const line: InvoiceLine = {
      invoiceId: 'inv_3',
      lineNo: 1,
      originalLineNo: null,
      description: 'Tiles 600x600',
      hsnCode: '69072100',
      quantity: '10',
      unit: 'BOX',
      taxablePaise: 500_000n,
      discountPaise: 0n,
      gstRateBps: 0,
      cgstPaise: 0n,
      sgstPaise: 0n,
      igstPaise: 0n,
      levies: [],
      levyPaise: 0n,
      totalPaise: 500_000n,
    };
    const doc = einvoiceDocumentOf({
      invoice: invoiceRow({
        id: 'inv_3',
        placeOfSupply: '96',
        taxablePaise: 500_000n,
        cgstPaise: 0n,
        sgstPaise: 0n,
        totalPaise: 500_000n,
      }),
      lines: [line],
    });
    expect(doc.supplyType).toBe('EXPWOP');
    expect(doc.items).toEqual([
      expect.objectContaining({ hsn: '69072100', isService: false, quantity: '10', unit: 'BOX' }),
    ]);
    expect(payloadFor('1.1', doc).ItemList[0]).toMatchObject({ Qty: 10, UnitPrice: 500 });
  });
});

describe('what the IRP would refuse is caught before it is sent', () => {
  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      expect(error).toBeInstanceOf(EInvoiceDataError);
      return (error as EInvoiceDataError).code;
    }
    return 'built';
  };
  const doc = () => einvoiceDocumentOf({ invoice: invoiceRow(), lines: [] });

  it('refuses an address without a PIN code, never guessing one', () => {
    const issuer = invoiceRow().platformIssuer!;
    expect(
      code(() =>
        einvoiceDocumentOf({
          invoice: invoiceRow({
            platformIssuer: { ...issuer, address: 'Bengaluru, Karnataka, India' },
          }),
          lines: [],
        }),
      ),
    ).toBe('EINVOICE_ADDRESS_INCOMPLETE');
  });

  it('waits for a recipient’s missing details, naming the one missing', () => {
    const bare = invoiceRow({ recipientName: null, recipientAddress: null });
    expect(code(() => einvoiceDocumentOf({ invoice: bare, lines: [] }))).toBe(
      'EINVOICE_BUYER_DETAILS_MISSING',
    );
    const message = (invoice: Invoice) => {
      try {
        einvoiceDocumentOf({ invoice, lines: [] });
      } catch (error) {
        return [(error as EInvoiceDataError).field, (error as EInvoiceDataError).message];
      }
      return [];
    };
    expect(message(bare)).toEqual([
      'BuyerDtls.LglNm',
      "The recipient's legal name and registered address are missing.",
    ]);
    expect(message(invoiceRow({ recipientAddress: null }))).toEqual([
      'BuyerDtls.Addr1',
      "The recipient's registered address is missing.",
    ]);
    // A recipient's address without its PIN code waits as a missing detail, the PIN code named.
    expect(message(invoiceRow({ recipientAddress: '4 Residency Road, Bengaluru' }))).toEqual([
      'BuyerDtls.Pin',
      "The recipient's PIN code is missing: its registered address has none.",
    ]);
    // Details from elsewhere stand in for the invoice's own.
    const given = einvoiceDocumentOf({
      invoice: bare,
      lines: [],
      buyer: { legalName: 'Sharma Interiors', address: 'Plot 9, Mysuru 570001' },
    });
    expect(given.buyer).toMatchObject({ pincode: '570001', location: 'Mysuru' });
  });

  it('refuses a supplier’s document without the supplier’s name and address (FG-06)', () => {
    expect(
      code(() => einvoiceDocumentOf({ invoice: invoiceRow({ issuerRef: 'org_x' }), lines: [] })),
    ).toBe('EINVOICE_SUPPLIER_DETAILS_MISSING');
  });

  it('refuses a levy reported in a column the schema has none for', () => {
    const d = doc();
    const items = [{ ...d.items[0]!, levies: [] }];
    const levied = {
      ...d,
      items: [
        {
          ...items[0]!,
          levies: [
            {
              code: 'GREEN_LEVY',
              returnColumn: 'green_levy',
              computation: 'ad_valorem' as const,
              rateBps: 100,
              amountPaise: 10_000n,
              basePaise: 1_000_000n,
            },
          ],
        },
      ],
      totalPaise: 1_190_000n,
    };
    expect(code(() => buildInvPayload['1.1'](levied))).toBe('EINVOICE_LEVY_UNMAPPED');
  });

  it('refuses GST at no rate the IRP lists, totals that do not add up, and an unknown schema', () => {
    expect(
      code(() =>
        einvoiceDocumentOf({
          invoice: invoiceRow({ cgstPaise: 35_000n, sgstPaise: 35_000n, totalPaise: 1_070_000n }),
          lines: [],
        }),
      ),
    ).toBe('EINVOICE_RATE_UNKNOWN');
    expect(code(() => buildInvPayload['1.1']({ ...doc(), totalPaise: 1_180_001n }))).toBe(
      'EINVOICE_TOTALS_DIFFER',
    );
    expect(code(() => payloadFor('2.0', doc()))).toBe('EINVOICE_SCHEMA_UNKNOWN');
    expect(code(() => buildInvPayload['1.1']({ ...doc(), number: '0CM/1' }))).toBe(
      'EINVOICE_FIELD_INVALID',
    );
  });
});

describe('addresses and dates in the IRP’s terms', () => {
  it('reads the PIN code and the locality from the address text', () => {
    expect(
      partyFromText(
        {
          gstin: BUYER_GSTIN,
          legalName: 'Sharma Interiors',
          address: 'Plot 4, Indiranagar, Bengaluru - 560038',
        },
        'BuyerDtls',
      ),
    ).toEqual({
      gstin: BUYER_GSTIN,
      legalName: 'Sharma Interiors',
      addr1: 'Plot 4, Indiranagar, Bengaluru',
      location: 'Bengaluru',
      pincode: '560038',
      stateCode: '29',
    });
    // As core-api formats Network's address: the state in capitals beside the PIN code.
    expect(
      partyFromText(
        {
          gstin: BUYER_GSTIN,
          legalName: 'Kaveri Building Supplies Pvt Ltd',
          address: '14 Old Madras Road, Bengaluru, KA 560016',
        },
        'BuyerDtls',
      ),
    ).toMatchObject({ addr1: '14 Old Madras Road, Bengaluru, KA', location: 'Bengaluru' });
    const long = `${'Unit 12, Tower B, '.repeat(8)}Whitefield, Bengaluru 560066`;
    const party = partyFromText(
      { gstin: BUYER_GSTIN, legalName: 'Sharma Interiors', address: long },
      'BuyerDtls',
    );
    expect(party.addr1.length).toBeLessThanOrEqual(100);
    expect(party.addr2?.length).toBeLessThanOrEqual(100);
  });

  it('dates by the IST day', () => {
    expect(irpDate(new Date('2026-03-31T18:29:59Z'))).toBe('31/03/2026');
    expect(irpDate(new Date('2026-03-31T18:30:00Z'))).toBe('01/04/2026');
  });
});

describe('applicability (per registration, date and kind)', () => {
  const rules: EInvoiceRules = { applicableFrom: '2026-10-01', documentKinds: ['commission'] };
  const subject = {
    kind: 'commission' as const,
    issuerRef: null,
    recipientGstin: BUYER_GSTIN,
    issuedAt: AT,
  };

  it('applies to the platform’s own B2B invoice of a listed kind from the registration’s day', () => {
    expect(einvoiceApplies(rules, subject)).toBe(true);
    // The day is IST: 23:59 on 30 September is before it, midnight on 1 October is on it.
    expect(einvoiceApplies(rules, { ...subject, issuedAt: new Date('2026-09-30T18:29:59Z') })).toBe(
      false,
    );
    expect(einvoiceApplies(rules, { ...subject, issuedAt: new Date('2026-09-30T18:30:00Z') })).toBe(
      true,
    );
  });

  it('leaves a consumer’s invoice, a seller’s own, an unlisted kind and a registration without a date', () => {
    expect(einvoiceApplies(rules, { ...subject, recipientGstin: null })).toBe(false);
    expect(einvoiceApplies(rules, { ...subject, issuerRef: 'org_seller' })).toBe(false);
    expect(einvoiceApplies(rules, { ...subject, kind: 'subscription' })).toBe(false);
    expect(einvoiceApplies(NO_EINVOICE, subject)).toBe(false);
  });

  it('reads the settings, refusing a value that does not fit (fail closed)', () => {
    const value = (key: string, v: unknown): [string, SettingValue] => [
      key,
      { key, rowId: null, value: v },
    ];
    const rows = (from: unknown, kinds: unknown = ['commission']) =>
      new Map<string, SettingValue>([
        value('tax.einvoice.applicable_from', from),
        value('tax.einvoice.document_kinds', kinds),
      ]);
    expect(einvoiceRulesOf(rows('none'))).toEqual({
      applicableFrom: null,
      documentKinds: ['commission'],
    });
    expect(einvoiceRulesOf(rows('2026-10-01')).applicableFrom).toBe('2026-10-01');
    expect(() => einvoiceRulesOf(rows('01/10/2026'))).toThrow(/applicable_from/);
    expect(() => einvoiceRulesOf(rows('none', 'commission'))).toThrow(/document_kinds/);
  });
});

describe('the mock IRP', () => {
  const NUMBER = 'CM/2627/000001';
  const payload = () => payloadFor('1.1', einvoiceDocumentOf({ invoice: invoiceRow(), lines: [] }));

  it('gives the IRN the IRP would, refuses a duplicate with the first, and cancels within 24 hours', async () => {
    let now = AT;
    const irp = new MockEInvoiceProvider('mock-irp-signing-key-for-tests', { now: () => now });
    const first = await irp.register(payload(), { gstin: BRAND_GSTIN });
    expect(first.irn).toBe(
      createHash('sha256').update(`${BRAND_GSTIN}INVCM/2627/0000012026-27`).digest('hex'),
    );
    expect(first.irn).toBe(irnOf(BRAND_GSTIN, 'INV', 'CM/2627/000001', '13/10/2026'));
    expect(first.signedQr.split('.')).toHaveLength(3);
    const qr = JSON.parse(
      JSON.parse(Buffer.from(first.signedQr.split('.')[1]!, 'base64url').toString()).data,
    );
    expect(qr).toMatchObject({ Irn: first.irn, BuyerGstin: BUYER_GSTIN, TotInvVal: 11800 });

    const again = await irp.register(payload(), { gstin: BRAND_GSTIN }).catch((e: unknown) => e);
    expect(again).toBeInstanceOf(EInvoiceRefusal);
    expect((again as EInvoiceRefusal).duplicate).toBe(true);
    expect((again as EInvoiceRefusal).existing).toEqual(first);
    expect((again as EInvoiceRefusal).duplicateOf).toEqual({
      irn: first.irn,
      ackNo: first.ackNo,
      ackAt: first.ackAt,
    });
    expect(
      await irp.fetch({ gstin: BRAND_GSTIN, docType: 'INV', docNo: NUMBER, docDate: '13/10/2026' }),
    ).toEqual(first);

    now = new Date(AT.getTime() + 25 * 3_600_000);
    const late = await irp
      .cancel({ gstin: BRAND_GSTIN, irn: first.irn, reason: 'data_entry_mistake', remark: 'Wrong' })
      .catch((e: unknown) => e);
    expect((late as EInvoiceRefusal).errors[0]?.code).toBe('2270');
    now = new Date(AT.getTime() + 23 * 3_600_000);
    const done = await irp.cancel({
      gstin: BRAND_GSTIN,
      irn: first.irn,
      reason: 'data_entry_mistake',
      remark: 'Wrong amount',
    });
    expect(done).toEqual({ irn: first.irn, cancelledAt: now });
    const ref = {
      gstin: BRAND_GSTIN,
      docType: 'INV',
      docNo: NUMBER,
      docDate: '13/10/2026',
    } as const;
    // Found cancelled; after two days no longer by its details (NIC's 2283), only by its IRN.
    expect(await irp.fetch(ref)).toEqual({ ...first, cancelledAt: now });
    now = new Date(AT.getTime() + 49 * 3_600_000);
    expect(await irp.fetch(ref)).toBeNull();
    expect(await irp.fetch({ ...ref, irn: first.irn })).toEqual({
      ...first,
      cancelledAt: done.cancelledAt,
    });
  });
});
