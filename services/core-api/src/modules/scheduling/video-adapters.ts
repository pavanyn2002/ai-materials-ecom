// Video meeting adapters this release ships (docs/design/video-meetings.md §6, D37;
// adaptability.md §8): Google Calendar with Meet, and the mock (refused in production).
// VIDEO_PROVIDER stays the default while no provider instance is in force.
import { defineAdapter, ProviderTestError } from '@platform/kernel/providers';
import { z } from 'zod';
import { googleMeet } from './google-meet';
import { mockVideoMeetings, VideoUnavailableError, type VideoMeetings } from './video';

/** A meeting no booking has: deleting it proves the token and the calendar, and changes nothing. */
const TEST_BOOKING = 'provider-connection-test';

export const VIDEO_ADAPTERS = [
  defineAdapter({
    kind: 'video',
    name: 'mock',
    label: 'Mock meetings',
    /** Where the mock's links point: the public site. */
    configSchema: z.strictObject({ linkBaseUrl: z.url() }),
    secretNames: [],
    webhooks: false,
    production: false,
    capabilities: [],
    create: ({ config }): VideoMeetings => mockVideoMeetings(config.linkBaseUrl),
    async test() {},
  }),
  defineAdapter({
    kind: 'video',
    name: 'google',
    label: 'Google Meet',
    configSchema: z.strictObject({
      /** The service account's `client_email`. */
      serviceAccountEmail: z.email(),
      /** The Workspace user it acts as: the meetings' organiser. */
      calendarUser: z.email(),
      calendarId: z.string().min(1).max(200).default('primary'),
    }),
    /** The service account's PEM private key. */
    secretNames: ['GOOGLE_CALENDAR_SA_PRIVATE_KEY'],
    webhooks: false,
    production: true,
    capabilities: ['invites'],
    create: ({ config, secrets }): VideoMeetings =>
      googleMeet({
        serviceAccountEmail: config.serviceAccountEmail,
        privateKey: secrets.GOOGLE_CALENDAR_SA_PRIVATE_KEY ?? '',
        calendarUser: config.calendarUser,
        calendarId: config.calendarId,
      }),
    async test({ config, secrets }) {
      let meetings: VideoMeetings;
      try {
        meetings = googleMeet({
          serviceAccountEmail: config.serviceAccountEmail,
          privateKey: secrets.GOOGLE_CALENDAR_SA_PRIVATE_KEY ?? '',
          calendarUser: config.calendarUser,
          calendarId: config.calendarId,
        });
      } catch {
        // Not a PEM private key: the secret holds something else.
        throw new ProviderTestError('secret_unreadable');
      }
      try {
        await meetings.cancel({ bookingId: TEST_BOOKING });
      } catch (error) {
        const status = error instanceof VideoUnavailableError ? error.status : undefined;
        if (status === undefined) throw new ProviderTestError('unreachable');
        if (status === 400 || status === 401 || status === 403) {
          throw new ProviderTestError('credentials_refused');
        }
        throw new ProviderTestError('unexpected_answer');
      }
    },
  }),
];
