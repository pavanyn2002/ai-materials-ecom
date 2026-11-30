// The own-photo visualiser's public API (docs/design/own-photo-visualiser.md): a customer's own
// room photos, marked and saved to boards. app.ts wires it to Media and Boards; the server runs
// its retention job.
export * from './rules';
export { ownRooms, type OwnRoom } from './schema';
export {
  createOwnRooms,
  type OwnRoomPorts,
  type OwnRooms,
  type RoomPhoto,
  type RoomView,
} from './service';
export { registerOwnRoomRoutes } from './routes';
export { roomsPersonalData } from './personal-data';
