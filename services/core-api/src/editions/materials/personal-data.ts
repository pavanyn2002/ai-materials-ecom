// Materials' personal-data parts (data-rights.md §6; src/privacy-ports.ts places them in the
// erasure order). Read in every edition of a build that holds Materials, so a request still finds
// rows made under an earlier edition (E2).
import { boardsPersonalData } from '../../modules/boards';
import { cataloguePersonalData } from '../../modules/catalogue';
import { commercePersonalData, customerShipmentReferences } from '../../modules/commerce';
import { logisticsPersonalData } from '../../modules/logistics';
import { rentalsPersonalData } from '../../modules/rentals';
import { roomsPersonalData } from '../../modules/rooms';
import type { MaterialsPersonalData, PersonalDataBase } from '../server-kit';

export function materialsPersonalDataParts(base: PersonalDataBase): MaterialsPersonalData {
  return {
    commerce: commercePersonalData(base),
    // Shipments of the person's orders and returns, which Commerce names (Logistics knows none).
    logistics: logisticsPersonalData({ ...base, references: customerShipmentReferences }),
    boards: boardsPersonalData(base),
    rooms: roomsPersonalData(base),
    rentals: rentalsPersonalData(base),
    catalogue: cataloguePersonalData(base),
  };
}
