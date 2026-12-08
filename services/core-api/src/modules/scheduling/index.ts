// Scheduling public API (docs/design/scheduling.md). Projects and quick jobs book through the
// service; nothing else in the module is imported from outside.
export { registerSchedulingRoutes } from './routes';
export * from './rules';
export {
  schedulingBookings,
  schedulingHours,
  schedulingResources,
  schedulingTimeOff,
  type BookingStatus,
} from './schema';
export { DEMO_CONSULT_HOURS, seedConsultCalendar } from './seed';
export * from './settings';
export { BOOKING } from './store';
export {
  createSchedulingService,
  type Booking,
  type BookInput,
  type Contacts,
  type MeetingErrorHandler,
  type Resource,
  type SchedulingService,
} from './service';
export { eventIdFor, googleMeet, type GoogleMeetOptions } from './google-meet';
export { backoffMs, hasMeeting, MAX_MEETING_ATTEMPTS } from './meetings';
export {
  mockVideoMeetings,
  VideoUnavailableError,
  type MeetingDetails,
  type VideoMeetings,
} from './video';
// Its part in a person's data rights (docs/design/data-rights.md §6).
export { schedulingPersonalData } from './personal-data';
// Its provider adapters (adaptability.md §8, R3-32).
export { VIDEO_ADAPTERS } from './video-adapters';
