// Equipment rental's public API (docs/design/equipment-rental.md). Other modules reach it only
// through what is exported here.
export * from './rules';
export {
  rentalBlocks,
  rentalBookings,
  rentalDisputes,
  rentalEquipment,
  rentalProofMedia,
  rentalRecords,
  type Booking as RentalBooking,
  type Equipment as RentalEquipmentRow,
} from './schema';
export { createRentals, type Rentals, type RentalsDeps } from './service';
export type { DepositIntent, RentalPorts } from './ports';
export { registerRentalRoutes } from './routes';
export { rentalSettings } from './settings';
// A renter's data rights (data-rights.md §6): bookings, records and disputes.
export { OPEN_BOOKINGS, rentalsPersonalData } from './personal-data';
