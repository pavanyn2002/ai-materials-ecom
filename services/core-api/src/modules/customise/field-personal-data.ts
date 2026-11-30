// Custom fields' part in a person's data rights (docs/design/data-rights.md §6;
// adaptability.md §6.1, D-ADAPT-9). Export: the values on the person's records of every field not
// in force as holding no personal data (`direct`, `sensitive`, and values a retired field left),
// with the field's label. Erasure: those values are removed from the person's records (detach);
// the records are their modules', which erase their own columns. Blocks nothing. Listed first, so
// it reads the records before any module detaches them from the person.
import type { PersonalDataPart } from '../privacy';
import type { CustomFields } from './fields';

export function customFieldsPersonalData(fields: CustomFields): PersonalDataPart {
  return {
    name: 'core-api.custom-fields',
    export: async (userId) => ({ custom_field_values: await fields.exportOf(userId) }),
    blockers: async () => [],
    async erase(userId, { requestId }) {
      const counts = await fields.eraseOf(userId, requestId);
      const detached = Object.fromEntries(
        Object.entries(counts).map(([recordType, n]) => [`custom fields on ${recordType}`, n]),
      );
      return { deleted: {}, detached, held: [] };
    },
  };
}
