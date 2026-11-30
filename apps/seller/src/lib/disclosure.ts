// What a seller tells customers on its application (consumer-protection-2026.md CP1, CP3): its own
// customer-care phone and email, shown on the seller card beside {Brand}'s support desk, and its
// Udyam number, optional. core-api checks the formats; this only shapes what the form sent. Pure:
// tested.

export interface DisclosureFields {
  carePhone?: string | undefined;
  careEmail?: string | undefined;
  udyamNumber?: string | undefined;
}

/**
 * The care contact and Udyam number as the application sends them: each field is always on the
 * form, so a blank one clears what was saved (null).
 */
export function disclosureOf(d: DisclosureFields): {
  carePhone: string | null;
  careEmail: string | null;
  udyamNumber: string | null;
} {
  const given = (value: string | undefined) => (value && value.trim() !== '' ? value.trim() : null);
  return {
    carePhone: given(d.carePhone),
    careEmail: given(d.careEmail),
    udyamNumber: given(d.udyamNumber)?.toUpperCase() ?? null,
  };
}
