// What a seller tells customers on its application (consumer-protection-2026.md CP1, CP3): its own
// customer care and its Udyam number, sent as typed and cleared when left blank.
import { describe, expect, it } from 'vitest';
import { disclosureOf } from '../src/lib/disclosure';

describe('the care contact and Udyam number', () => {
  it('sends what was typed, the Udyam number in capitals', () => {
    expect(
      disclosureOf({
        carePhone: ' 080 4000 1234 ',
        careEmail: 'care@kaveri.example',
        udyamNumber: 'udyam-ka-03-0001234',
      }),
    ).toEqual({
      carePhone: '080 4000 1234',
      careEmail: 'care@kaveri.example',
      udyamNumber: 'UDYAM-KA-03-0001234',
    });
  });

  it('clears a blank or missing field', () => {
    expect(disclosureOf({ carePhone: '', careEmail: '   ' })).toEqual({
      carePhone: null,
      careEmail: null,
      udyamNumber: null,
    });
  });
});
